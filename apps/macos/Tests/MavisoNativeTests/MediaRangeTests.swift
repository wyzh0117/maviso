import XCTest
@testable import MavisoNative
final class MediaRangeTests:XCTestCase {
    func testSingleRangesSupportSeekAndRejectMalformedOrOutsideBytes()throws{
        XCTAssertEqual(try MediaByteRange.parse(nil,size:100),MediaByteRange(start:0,end:99,partial:false))
        XCTAssertEqual(try MediaByteRange.parse("bytes=20-39",size:100),MediaByteRange(start:20,end:39,partial:true))
        XCTAssertEqual(try MediaByteRange.parse("bytes=-10",size:100),MediaByteRange(start:90,end:99,partial:true))
        XCTAssertEqual(try MediaByteRange.parse("bytes=90-",size:100),MediaByteRange(start:90,end:99,partial:true))
        for value in ["bytes=100-","bytes=20-10","bytes=-0","bytes=0-1,4-5","items=1-2"]{XCTAssertThrowsError(try MediaByteRange.parse(value,size:100))}
    }
}
