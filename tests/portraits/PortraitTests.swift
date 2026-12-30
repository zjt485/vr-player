import XCTest
final class PortraitTests: XCTestCase {
    @MainActor
    func testPeople() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .landscapeLeft
        for (name, movie) in [("stage","stereo"),("street","wide"),("desk","desk"),("group","group"),("hall","hall")] {
            let app = XCUIApplication()
            app.launchArguments = ["--fixture"]
            app.launchEnvironment["TEST_MOVIE"] = movie
            app.launch()
            for i in 0..<8 {
                let next = app.buttons["camera-\(i)"]
                XCTAssertTrue(next.waitForExistence(timeout: i == 0 ? 35 : 6))
                Thread.sleep(forTimeInterval: 0.75)
                let shot = XCUIScreen.main.screenshot()
                XCTAssertGreaterThan(shot.image.size.width,shot.image.size.height)
                let a = XCTAttachment(screenshot: shot)
                a.name = "\(name)-\(i)"
                a.lifetime = .keepAlways
                add(a)
                print("VRTEST \(name) camera \(i) \(shot.image.size)")
                if i < 7 { next.tap() }
            }
            app.terminate()
        }
    }
}
