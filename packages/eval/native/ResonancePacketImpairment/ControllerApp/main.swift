import Foundation
import PacketTunnelControl

do {
  guard let invocation = try DriverInvocation.parse(CommandLine.arguments) else { exit(0) }
  guard let evidence = PacketRuntimeDriver().execute(invocation) else { exit(0) }
  var data = try evidence.jsonData()
  data.append(0x0a)
  FileHandle.standardOutput.write(data)
  exit(evidence.succeeded ? 0 : 1)
} catch {
  FileHandle.standardError.write(Data("\(error.localizedDescription)\n\(DriverInvocation.usage)\n".utf8))
  exit(64)
}
