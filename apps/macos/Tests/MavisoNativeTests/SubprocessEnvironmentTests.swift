import XCTest
import Foundation
@testable import MavisoNative
final class SubprocessEnvironmentTests:XCTestCase {
    func testUtilityChildDoesNotInheritParentSecretEnvironment()throws{
        let variable="MAVISO_SYNTHETIC_ENV_PROBE_"+UUID().uuidString.replacingOccurrences(of:"-",with:"")
        setenv(variable,"public-test-sentinel",1);defer{unsetenv(variable)}
        let child=Process(),pipe=Pipe();child.executableURL=URL(fileURLWithPath:"/usr/bin/env");child.environment=SubprocessEnvironment.utility();child.standardOutput=pipe
        try child.run();let data=pipe.fileHandleForReading.readDataToEndOfFile();child.waitUntilExit()
        XCTAssertEqual(child.terminationStatus,0)
        let text=String(data:data,encoding:.utf8)!;XCTAssertFalse(text.contains(variable));XCTAssertFalse(text.contains("public-test-sentinel"));XCTAssertFalse(text.contains("MAVISO_DEEPSEEK_TEST_KEY"))
    }
}
