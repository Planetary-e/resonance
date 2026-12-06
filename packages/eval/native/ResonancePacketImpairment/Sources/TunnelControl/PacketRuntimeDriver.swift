import Foundation
@preconcurrency import NetworkExtension
import PacketShaper

public enum RuntimeDriverError: Error, Equatable, LocalizedError {
  case timeout(String)
  case lifecycleFailed(String)
  case rebootRequired
  case probeUnavailable(String)

  public var errorDescription: String? {
    switch self {
    case .timeout(let state): "Timed out waiting for tunnel state \(state)"
    case .lifecycleFailed(let message): message
    case .rebootRequired: "The system extension requires a reboot before this driver can continue"
    case .probeUnavailable(let path): "No executable destination probe is available at \(path)"
    }
  }
}

private final class ConfigurationResultBox: @unchecked Sendable {
  private let lock = NSLock()
  private var result: Result<Void, Error>?

  func store(_ result: Result<Void, Error>) {
    lock.lock()
    self.result = result
    lock.unlock()
  }

  func load() -> Result<Void, Error>? {
    lock.lock()
    defer { lock.unlock() }
    return result
  }
}

public final class PacketRuntimeDriver {
  private let controller: PacketTunnelController

  public init(controller: PacketTunnelController = PacketTunnelController()) {
    self.controller = controller
  }

  public func execute(_ invocation: DriverInvocation) -> RuntimeEvidence? {
    if invocation.action == .validate {
      try? invocation.configuration().validate()
      return nil
    }
    var evidence = RuntimeEvidence(invocation: invocation, startedAt: Date())
    let verifiedIdentity = RuntimeIdentityCollector.verifiedEnvironment(
      repositoryPath: invocation.repositoryPath
    )
    if invocation.action == .cleanup {
      executeCleanup(invocation: invocation, evidence: &evidence)
    } else {
      executeRun(invocation: invocation, evidence: &evidence)
    }
    evidence.completedAt = Date()
    Self.attachVerifiedIdentity(verifiedIdentity, to: &evidence)
    return evidence
  }

  static func attachVerifiedIdentity(
    _ identity: RuntimeVerifiedIdentity?,
    to evidence: inout RuntimeEvidence
  ) {
    guard evidence.succeeded, let identity else {
      evidence.signedBuild = nil
      evidence.sourceIdentity = nil
      return
    }
    evidence.signedBuild = identity.signedBuild
    evidence.sourceIdentity = identity.sourceIdentity
  }

  private func executeRun(invocation: DriverInvocation, evidence: inout RuntimeEvidence) {
    var activationAttempted = false
    var startAttempted = false
    var operationError: Error?
    do {
      record("activate", &evidence)
      activationAttempted = true
      try controller.activateExtension()
      try waitForState(.stopped, timeout: invocation.timeout, evidence: &evidence)

      record("configure", &evidence)
      try configure(invocation.configuration(), timeout: invocation.timeout)

      record("start", &evidence)
      startAttempted = true
      try controller.startTunnel()
      try waitForState(.running, timeout: invocation.timeout, evidence: &evidence)

      record("probe", &evidence)
      evidence.probe = try probe(destination: invocation.destination)

      record("counters", &evidence)
      evidence.counters = CounterEvidence(try controller.sharedCounters())
    } catch {
      operationError = error
      record("operationError", &evidence, detail: error.localizedDescription)
    }

    var cleanupErrors: [String] = []
    if startAttempted {
      do {
        record("stop", &evidence)
        try controller.stopTunnel()
        try waitForState(.stopped, timeout: invocation.timeout, evidence: &evidence)
      } catch {
        cleanupErrors.append(error.localizedDescription)
        record("stopError", &evidence, detail: error.localizedDescription)
      }
    }
    if activationAttempted {
      do {
        record("deactivate", &evidence)
        try controller.deactivateExtension()
        try waitForState(.disabled, timeout: invocation.timeout, evidence: &evidence)
      } catch {
        cleanupErrors.append(error.localizedDescription)
        record("deactivateError", &evidence, detail: error.localizedDescription)
      }
    }
    let errors = [operationError?.localizedDescription].compactMap { $0 } + cleanupErrors
    evidence.succeeded = errors.isEmpty
    evidence.errorDescription = errors.isEmpty ? nil : errors.joined(separator: "; ")
  }

  private func executeCleanup(invocation: DriverInvocation, evidence: inout RuntimeEvidence) {
    var errors: [String] = []
    if controller.state == .starting || controller.state == .running {
      do {
        record("stop", &evidence)
        try controller.stopTunnel()
        try waitForState(.stopped, timeout: invocation.timeout, evidence: &evidence)
      } catch {
        errors.append(error.localizedDescription)
        record("stopError", &evidence, detail: error.localizedDescription)
      }
    } else {
      record("stopSkipped", &evidence, detail: "No active connection in this controller")
    }
    do {
      record("deactivate", &evidence)
      try controller.deactivateExtension()
      try waitForState(.disabled, timeout: invocation.timeout, evidence: &evidence)
    } catch {
      errors.append(error.localizedDescription)
      record("deactivateError", &evidence, detail: error.localizedDescription)
    }
    evidence.succeeded = errors.isEmpty
    evidence.errorDescription = errors.isEmpty ? nil : errors.joined(separator: "; ")
  }

  private func configure(_ configuration: ProviderConfiguration, timeout: TimeInterval) throws {
    let resultBox = ConfigurationResultBox()
    controller.configure(configuration) { resultBox.store($0) }
    let deadline = Date().addingTimeInterval(timeout)
    while resultBox.load() == nil {
      guard Date() < deadline else { throw RuntimeDriverError.timeout("configuration") }
      RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.02))
    }
    if case .failure(let error) = resultBox.load() { throw error }
  }

  private func waitForState(
    _ target: TunnelLifecycleState,
    timeout: TimeInterval,
    evidence: inout RuntimeEvidence
  ) throws {
    let deadline = Date().addingTimeInterval(timeout)
    while controller.state != target {
      if controller.state == .awaitingReboot { throw RuntimeDriverError.rebootRequired }
      if case .failed(let message) = controller.state {
        throw RuntimeDriverError.lifecycleFailed(message)
      }
      guard Date() < deadline else { throw RuntimeDriverError.timeout(target.debugName) }
      RunLoop.main.run(mode: .default, before: Date(timeIntervalSinceNow: 0.02))
    }
    record("state", &evidence, detail: target.debugName)
  }

  private func probe(destination: PacketAddress) throws -> ProbeEvidence {
    let executable = destination.bytes.count == 4 ? "/sbin/ping" : "/sbin/ping6"
    guard FileManager.default.isExecutableFile(atPath: executable) else {
      throw RuntimeDriverError.probeUnavailable(executable)
    }
    let arguments = ["-c", "5", "-n", "-W", "2000", destination.description]
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    try process.run()
    process.waitUntilExit()
    let output = String(
      data: pipe.fileHandleForReading.readDataToEndOfFile(),
      encoding: .utf8
    ) ?? ""
    let command = ([executable] + arguments).joined(separator: " ")
    return try RuntimeEvidence.parseProbeOutput(
      output,
      command: command,
      destination: destination.description,
      exitStatus: process.terminationStatus
    )
  }

  private func record(
    _ name: String,
    _ evidence: inout RuntimeEvidence,
    detail: String? = nil
  ) {
    evidence.events.append(RuntimeLifecycleEvent(
      sequence: evidence.events.count + 1,
      name: name,
      timestamp: Date(),
      detail: detail
    ))
  }
}

private extension TunnelLifecycleState {
  var debugName: String {
    switch self {
    case .disabled: "disabled"
    case .activating: "activating"
    case .awaitingUserApproval: "awaitingUserApproval"
    case .awaitingReboot: "awaitingReboot"
    case .deactivating: "deactivating"
    case .configuring: "configuring"
    case .stopped: "stopped"
    case .starting: "starting"
    case .running: "running"
    case .stopping: "stopping"
    case .failed(let message): "failed(\(message))"
    }
  }
}
