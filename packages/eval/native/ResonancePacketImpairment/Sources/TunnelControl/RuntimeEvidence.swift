import Foundation
import PacketShaper

public struct RuntimeLifecycleEvent: Codable, Equatable {
  public let sequence: Int
  public let name: String
  public let timestamp: Date
  public let detail: String?

  public init(sequence: Int, name: String, timestamp: Date, detail: String? = nil) {
    self.sequence = sequence
    self.name = name
    self.timestamp = timestamp
    self.detail = detail
  }
}

public struct CounterEvidence: Codable, Equatable {
  public let profileDrop: Int
  public let overflowDrop: Int
  public let forwarded: Int
  public let malformed: Int
  public let delayed: Int
  public let cancelled: Int

  public init(_ counters: ShaperCounters) {
    profileDrop = counters.profileDrop
    overflowDrop = counters.overflowDrop
    forwarded = counters.forwarded
    malformed = counters.malformed
    delayed = counters.delayed
    cancelled = counters.cancelled
  }
}

public struct ProbeEvidence: Codable, Equatable {
  public let command: String
  public let destination: String
  public let exitStatus: Int32
  public let transmitted: Int
  public let received: Int
  public let packetLossPercent: Double
  public let minimumRTTMilliseconds: Double?
  public let averageRTTMilliseconds: Double?
  public let maximumRTTMilliseconds: Double?
  public let standardDeviationRTTMilliseconds: Double?
}

public enum ProbeOutputError: Error, Equatable, LocalizedError {
  case invalidOutput

  public var errorDescription: String? { "The destination probe output could not be parsed" }
}

public struct SignedBuildEvidence: Codable, Equatable {
  public let bundleIdentifier: String
  public let systemExtensionBundleIdentifier: String
  public let teamIdentifier: String
  public let authorities: [String]
  public let systemExtensionAuthorities: [String]
  public let strictlyVerifiedTargets: [String]
  public let verifiedAt: Date
}

public struct SourceIdentityEvidence: Codable, Equatable {
  public let headSHA: String
  public let sourceSHA256: [String: String]
  public let capturedBeforeLifecycle: Bool
  public let provesBinaryContents: Bool
}

public struct RuntimeEvidence: Codable, Equatable {
  public let schemaVersion: Int
  public let operation: RuntimeAction
  public let profile: RuntimeProfile
  public let destination: String
  public let localAddress: String
  public let startedAt: Date
  public var completedAt: Date?
  public var succeeded: Bool
  public var errorDescription: String?
  public var events: [RuntimeLifecycleEvent]
  public var counters: CounterEvidence?
  public var probe: ProbeEvidence?
  public var signedBuild: SignedBuildEvidence?
  public var sourceIdentity: SourceIdentityEvidence?

  public init(invocation: DriverInvocation, startedAt: Date) {
    schemaVersion = 1
    operation = invocation.action
    profile = invocation.profile
    destination = invocation.destination.description
    localAddress = invocation.localAddress.description
    self.startedAt = startedAt
    completedAt = nil
    succeeded = false
    errorDescription = nil
    events = []
    counters = nil
    probe = nil
    signedBuild = nil
    sourceIdentity = nil
  }

  public func jsonData() throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    encoder.dateEncodingStrategy = .iso8601
    return try encoder.encode(self)
  }

  public static func parseProbeOutput(
    _ output: String,
    command: String,
    destination: String,
    exitStatus: Int32
  ) throws -> ProbeEvidence {
    let summary = try firstMatch(
      pattern: #"(\d+) packets transmitted, (\d+)(?: packets)? received, ([\d.]+)% packet loss"#,
      in: output
    )
    guard let transmitted = Int(summary[1]), let received = Int(summary[2]),
      let loss = Double(summary[3]) else {
      throw ProbeOutputError.invalidOutput
    }
    let rtt = try? firstMatch(
      pattern: #"min/avg/max/(?:stddev|mdev) = ([\d.]+)/([\d.]+)/([\d.]+)/([\d.]+) ms"#,
      in: output
    )
    return ProbeEvidence(
      command: command,
      destination: destination,
      exitStatus: exitStatus,
      transmitted: transmitted,
      received: received,
      packetLossPercent: loss,
      minimumRTTMilliseconds: rtt.flatMap { Double($0[1]) },
      averageRTTMilliseconds: rtt.flatMap { Double($0[2]) },
      maximumRTTMilliseconds: rtt.flatMap { Double($0[3]) },
      standardDeviationRTTMilliseconds: rtt.flatMap { Double($0[4]) }
    )
  }

  private static func firstMatch(pattern: String, in text: String) throws -> [String] {
    let expression = try NSRegularExpression(pattern: pattern)
    let range = NSRange(text.startIndex..<text.endIndex, in: text)
    guard let match = expression.firstMatch(in: text, range: range),
      let matchRange = Range(match.range, in: text) else {
      throw ProbeOutputError.invalidOutput
    }
    let matched = String(text[matchRange])
    var captures = [matched]
    for index in 1..<match.numberOfRanges {
      if let captureRange = Range(match.range(at: index), in: text) {
        captures.append(String(text[captureRange]))
      } else {
        captures.append("")
      }
    }
    return captures
  }
}
