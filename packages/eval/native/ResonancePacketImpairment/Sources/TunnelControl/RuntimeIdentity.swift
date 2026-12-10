import CryptoKit
import Foundation

struct RuntimeVerifiedIdentity {
  let signedBuild: SignedBuildEvidence
  let sourceIdentity: SourceIdentityEvidence?
}

enum RuntimeIdentityCollector {
  static func verifiedEnvironment(repositoryPath: String?) -> RuntimeVerifiedIdentity? {
    guard let signedBuild = strictlyVerifiedBuild() else { return nil }
    return RuntimeVerifiedIdentity(
      signedBuild: signedBuild,
      sourceIdentity: sourceIdentity(repositoryPath: repositoryPath)
    )
  }

  private static func strictlyVerifiedBuild() -> SignedBuildEvidence? {
    let controllerPath = Bundle.main.bundlePath
    let extensionPath = (controllerPath as NSString).appendingPathComponent(
      "Contents/Library/SystemExtensions/PacketTunnel.systemextension"
    )
    guard Bundle.main.bundleIdentifier == PacketImpairmentIdentity.controllerBundleIdentifier,
      Bundle(path: extensionPath)?.bundleIdentifier == PacketImpairmentIdentity.tunnelBundleIdentifier,
      verifyStrictly(controllerPath),
      verifyStrictly(extensionPath),
      let controllerMetadata = signatureMetadata(controllerPath),
      let extensionMetadata = signatureMetadata(extensionPath),
      controllerMetadata.teamIdentifier == PacketImpairmentIdentity.teamIdentifier,
      extensionMetadata.teamIdentifier == PacketImpairmentIdentity.teamIdentifier,
      !controllerMetadata.authorities.isEmpty,
      !extensionMetadata.authorities.isEmpty else {
      return nil
    }
    return SignedBuildEvidence(
      bundleIdentifier: PacketImpairmentIdentity.controllerBundleIdentifier,
      systemExtensionBundleIdentifier: PacketImpairmentIdentity.tunnelBundleIdentifier,
      teamIdentifier: PacketImpairmentIdentity.teamIdentifier,
      authorities: controllerMetadata.authorities,
      systemExtensionAuthorities: extensionMetadata.authorities,
      strictlyVerifiedTargets: [controllerPath, extensionPath],
      verifiedAt: Date()
    )
  }

  private static func verifyStrictly(_ path: String) -> Bool {
    guard let result = runProcess(
      executable: "/usr/bin/codesign",
      arguments: ["--verify", "--strict", "--verbose=2", path]
    ) else {
      return false
    }
    return result.status == 0
  }

  private static func signatureMetadata(_ path: String) -> (
    teamIdentifier: String,
    authorities: [String]
  )? {
    guard let result = runProcess(
      executable: "/usr/bin/codesign",
      arguments: ["-dv", "--verbose=4", path]
    ), result.status == 0 else {
      return nil
    }
    let lines = result.output.components(separatedBy: .newlines)
    let authorities = lines.compactMap { line -> String? in
      guard line.hasPrefix("Authority=") else { return nil }
      return String(line.dropFirst("Authority=".count))
    }
    guard let teamLine = lines.first(where: { $0.hasPrefix("TeamIdentifier=") }) else { return nil }
    return (String(teamLine.dropFirst("TeamIdentifier=".count)), authorities)
  }

  private static func sourceIdentity(repositoryPath: String?) -> SourceIdentityEvidence? {
    guard let repositoryPath,
      let result = runProcess(
        executable: "/usr/bin/git",
        arguments: ["-C", repositoryPath, "rev-parse", "HEAD"]
      ), result.status == 0 else {
      return nil
    }
    let head = result.output.trimmingCharacters(in: .whitespacesAndNewlines)
    guard head.count == 40, head.allSatisfy(\.isHexDigit) else { return nil }
    let packageRoot = URL(fileURLWithPath: repositoryPath)
      .appendingPathComponent("packages/eval/native/ResonancePacketImpairment", isDirectory: true)
    guard FileManager.default.fileExists(atPath: packageRoot.appendingPathComponent("Package.swift").path) else {
      return nil
    }
    let allowedExtensions = ["swift", "plist", "pbxproj", "xcscheme", "entitlements", "sh", "md"]
    guard let enumerator = FileManager.default.enumerator(
      at: packageRoot,
      includingPropertiesForKeys: [.isRegularFileKey]
    ) else {
      return nil
    }
    var hashes: [String: String] = [:]
    for case let fileURL as URL in enumerator {
      guard !fileURL.path.contains("/.build/"), allowedExtensions.contains(fileURL.pathExtension),
        let data = try? Data(contentsOf: fileURL) else {
        continue
      }
      let path = fileURL.path.replacingOccurrences(of: packageRoot.path + "/", with: "")
      hashes[path] = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
    guard !hashes.isEmpty else { return nil }
    return SourceIdentityEvidence(
      headSHA: head,
      sourceSHA256: hashes,
      capturedBeforeLifecycle: true,
      provesBinaryContents: false
    )
  }

  private static func runProcess(executable: String, arguments: [String]) -> (status: Int32, output: String)? {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executable)
    process.arguments = arguments
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = pipe
    do {
      try process.run()
      process.waitUntilExit()
      let data = pipe.fileHandleForReading.readDataToEndOfFile()
      guard let output = String(data: data, encoding: .utf8) else { return nil }
      return (process.terminationStatus, output)
    } catch {
      return nil
    }
  }
}
