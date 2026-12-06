import Foundation
import PacketShaper

public enum RuntimeProfile: String, Codable, Sendable {
  case enabled
  case disabled
}

public enum RuntimeAction: String, Codable, Sendable {
  case run
  case cleanup
  case validate
}

public enum DriverArgumentError: Error, Equatable, LocalizedError {
  case invalidArguments(String)
  case missingValue(String)
  case invalidValue(String)
  case profileMismatch(action: String, profile: String)

  public var errorDescription: String? {
    switch self {
    case .invalidArguments(let message), .missingValue(let message), .invalidValue(let message): message
    case .profileMismatch(let action, let profile):
      "\(action) requires the \(action == "run" ? "enabled" : "disabled") profile, not \(profile)"
    }
  }
}

public struct DriverInvocation: Equatable, Sendable {
  public let action: RuntimeAction
  public let destination: PacketAddress
  public let localAddress: PacketAddress
  public let profile: RuntimeProfile
  public let repositoryPath: String?
  public let timeout: TimeInterval

  public static let usage = """
  ControllerApp run --destination IP --local-address IP --profile enabled [--repository PATH] [--timeout SECONDS]
  ControllerApp cleanup --destination IP --local-address IP --profile disabled [--repository PATH] [--timeout SECONDS]
  ControllerApp validate --destination IP --local-address IP --profile enabled|disabled
  """

  public static func parse(_ arguments: [String]) throws -> DriverInvocation? {
    guard arguments.count > 1 else { return nil }
    guard let action = RuntimeAction(rawValue: arguments[1]) else {
      throw DriverArgumentError.invalidArguments("Unknown action: \(arguments[1])")
    }
    guard (arguments.count - 2) % 2 == 0 else {
      throw DriverArgumentError.invalidArguments("Every option requires exactly one value")
    }
    var values: [String: String] = [:]
    for index in stride(from: 2, to: arguments.count, by: 2) {
      let option = arguments[index]
      guard ["--destination", "--local-address", "--profile", "--repository", "--timeout"].contains(option) else {
        throw DriverArgumentError.invalidArguments("Unknown option: \(option)")
      }
      guard values[option] == nil else {
        throw DriverArgumentError.invalidArguments("Duplicate option: \(option)")
      }
      values[option] = arguments[index + 1]
    }
    guard let destinationText = values["--destination"] else {
      throw DriverArgumentError.missingValue("Missing --destination")
    }
    guard let localText = values["--local-address"] else {
      throw DriverArgumentError.missingValue("Missing --local-address")
    }
    guard let profileText = values["--profile"], let profile = RuntimeProfile(rawValue: profileText) else {
      throw DriverArgumentError.missingValue("Missing or invalid --profile")
    }
    switch (action, profile) {
    case (.run, .enabled), (.cleanup, .disabled), (.validate, _):
      break
    default:
      throw DriverArgumentError.profileMismatch(action: action.rawValue, profile: profile.rawValue)
    }
    let destination: PacketAddress
    let localAddress: PacketAddress
    do {
      destination = try PacketAddress(destinationText)
      localAddress = try PacketAddress(localText)
    } catch {
      throw DriverArgumentError.invalidValue("Destination and local address must be valid IPv4 or IPv6 addresses")
    }
    let timeout = TimeInterval(values["--timeout"] ?? "300") ?? 0
    guard timeout > 0, timeout <= 3_600 else {
      throw DriverArgumentError.invalidValue("--timeout must be greater than 0 and at most 3600 seconds")
    }
    if values["--repository"]?.isEmpty == true {
      throw DriverArgumentError.invalidValue("--repository cannot be empty")
    }
    if action == .validate, values["--repository"] != nil || values["--timeout"] != nil {
      throw DriverArgumentError.invalidArguments("validate does not accept --repository or --timeout")
    }
    let invocation = DriverInvocation(
      action: action,
      destination: destination,
      localAddress: localAddress,
      profile: profile,
      repositoryPath: values["--repository"],
      timeout: timeout
    )
    try invocation.configuration().validate()
    return invocation
  }

  public func configuration() -> ProviderConfiguration {
    var configuration = ProviderConfiguration()
    configuration.enabled = profile == .enabled
    configuration.testDestinations = [destination]
    configuration.localAddresses = [localAddress]
    configuration.tunnelRemoteAddress = localAddress.description
    return configuration
  }
}
