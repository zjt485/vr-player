import XCTest
import UIKit

final class SmokeTests: XCTestCase {
    @MainActor
    func capture(_ label: String) -> UIImage {
        let shot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: shot)
        attachment.name = label
        attachment.lifetime = .keepAlways
        add(attachment)
        let image = shot.image
        print("VRTEST \(label) \(image.size)")
        return image
    }

    // Average a patch, not a single pixel, so the white grid cannot fake a pass.
    func rgb(_ image: UIImage, _ x: CGFloat = 0.5) -> [Int] {
        let w = image.size.width, h = image.size.height
        let area = CGRect(x: w*(x-0.045), y: h*0.455, width: w*0.09, height: h*0.09)
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        let patch = UIGraphicsImageRenderer(size: area.size, format: fmt).image { _ in
            image.draw(at: CGPoint(x: -area.minX, y: -area.minY))
        }
        var bytes = [UInt8](repeating: 0, count: 32*32*4)
        bytes.withUnsafeMutableBytes { raw in
            let c = CGContext(data: raw.baseAddress, width: 32, height: 32, bitsPerComponent: 8,
                              bytesPerRow: 32*4, space: CGColorSpaceCreateDeviceRGB(),
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            c.draw(patch.cgImage!, in: CGRect(x: 0,y: 0,width: 32,height: 32))
        }
        return (0...2).map { channel in
            stride(from: channel,to: bytes.count,by: 4).reduce(0) { $0 + Int(bytes[$1]) } / 1024
        }
    }

    @MainActor
    func expectColor(_ name: String, _ channel: Int, x: CGFloat = 0.5) {
        for _ in 0..<18 {
            let c = rgb(XCUIScreen.main.screenshot().image,x)
            if c[channel] > 125 && c[channel] > c[(channel+1)%3]+50 && c[channel] > c[(channel+2)%3]+50 {
                print("VRTEST \(name) RGB \(c)")
                _ = capture(name)
                return
            }
            Thread.sleep(forTimeInterval: 0.35)
        }
        let c = rgb(capture(name+"-error"),x)
        XCTFail("Expected dominant channel \(channel) in \(name), received \(c)")
    }

    @MainActor
    func testWelcomeAndPicker() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launch()
        let open = app.buttons["打开本地视频"]
        XCTAssertTrue(open.waitForExistence(timeout: 15))
        _ = capture("01-home")
        open.tap()
        let picker = app.descendants(matching: .any).matching(NSPredicate(
            format: "label IN %@", ["Cancel","取消","Browse","浏览","Recents","最近项目","On My iPhone","我的 iPhone"]
        )).firstMatch
        let appeared = picker.waitForExistence(timeout: 25)
        Thread.sleep(forTimeInterval: 1)
        _ = capture("02-picker")
        if !appeared { print("VRTEST picker details " + String(app.debugDescription.prefix(3000))) }
        XCTAssertTrue(appeared)
        XCTAssertTrue(app.state == .runningForeground)
        XCTAssertFalse(open.isHittable)
        app.terminate()
    }

    @MainActor
    func testPanZoomAndReset() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = XCUIApplication()
        app.launchArguments = ["--fixture"]
        app.launch()
        XCTAssertTrue(app.buttons["暂停"].waitForExistence(timeout: 15))
        expectColor("gesture-start",0)
        app.buttons["暂停"].tap()
        XCTAssertTrue(app.buttons["播放"].waitForExistence(timeout: 5))
        let center = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.68, dy: 0.52))
        // Ignore controls, status bar and the home indicator.
        @MainActor func grid(_ name: String) -> [UInt8] {
            Thread.sleep(forTimeInterval: 0.7)
            let screen = capture(name)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let sample = UIGraphicsImageRenderer(size: CGSize(width: 160,height: 40), format: format).image { _ in
                screen.draw(in: CGRect(x: -20,y: -30,width: 200,height: 100))
            }
            var result = [UInt8](repeating: 0,count: 160*40)
            result.withUnsafeMutableBytes { raw in
                let c = CGContext(data: raw.baseAddress,width: 160,height: 40,bitsPerComponent: 8,
                                  bytesPerRow: 160,space: CGColorSpaceCreateDeviceGray(),bitmapInfo: 0)!
                c.draw(sample.cgImage!, in: CGRect(x: 0,y: 0,width: 160,height: 40))
            }
            return result
        }
        func delta(_ a: [UInt8], _ b: [UInt8]) -> Int {
            zip(a,b).filter { abs(Int($0.0) - Int($0.1)) > 12 }.count
        }
        let base = grid("gesture-base")
        center.press(forDuration: 0.12, thenDragTo: end)
        let moved = grid("gesture-pan")
        app.pinch(withScale: 1.5, velocity: 1)
        let zoomed = grid("gesture-zoom")
        center.doubleTap()
        let reset = grid("gesture-reset")
        let pan = delta(base,moved), zoom = delta(moved,zoomed), rest = delta(base,reset)
        print("VRTEST gesture grid changed pixels /6400 pan=\(pan) zoom=\(zoom) reset=\(rest)")
        XCTAssertGreaterThan(pan, 80)
        XCTAssertGreaterThan(zoom, 80)
        XCTAssertLessThan(rest, 40)
        app.terminate()
        XCUIDevice.shared.orientation = .portrait
    }

    @MainActor
    func testPlaybackAndSeek() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["--fixture"]
        app.launch()
        let pause = app.buttons["暂停"]
        guard pause.waitForExistence(timeout: 15) else {
            _ = capture("open-error")
            print("VRTEST Open failed \(app.debugDescription.prefix(2400))")
            XCTFail("No playback controls")
            return
        }
        expectColor("03-portrait-left",0)
        let bar = app.descendants(matching: .any).matching(NSPredicate(format:"label == %@", "播放进度")).firstMatch
        XCTAssertTrue(bar.waitForExistence(timeout: 5))
        let initial = bar.value as? String
        Thread.sleep(forTimeInterval: 2)
        print("VRTEST playing \(initial ?? "-") to \(bar.value as? String ?? "-")")
        XCTAssertNotEqual(initial,bar.value as? String)
        pause.tap()
        XCTAssertTrue(app.buttons["播放"].waitForExistence(timeout: 4))
        XCUIDevice.shared.orientation = .landscapeLeft
        Thread.sleep(forTimeInterval: 1)
        XCTAssertGreaterThan(app.frame.width, app.frame.height)
        expectColor("04-landscape-paused",0)
        let from = bar.coordinate(withNormalizedOffset: CGVector(dx: 0.15,dy: 0.5))
        let to = bar.coordinate(withNormalizedOffset: CGVector(dx: 0.8,dy: 0.5))
        from.press(forDuration: 0.25,thenDragTo: to)
        expectColor("05-drag-forward",1)
        print("VRTEST paused drag landed \(bar.value as? String ?? "-")")
        XCTAssertTrue(app.buttons["播放"].exists)
        from.tap()
        expectColor("06-tap-back",0)
        app.buttons["播放"].tap()
        XCTAssertTrue(pause.waitForExistence(timeout: 5))
        to.tap()
        expectColor("07-playing-seek",1)
        XCTAssertTrue(pause.exists)
        pause.tap()
        app.buttons["画面设置"].tap()
        let right = app.buttons["右眼"]
        XCTAssertTrue(right.waitForExistence(timeout: 6))
        right.tap()
        app.buttons["鱼眼"].tap()
        _ = capture("08-settings")
        app.buttons["收起设置"].tap()
        expectColor("09-right-fisheye",2)
        app.buttons["画面设置"].tap()
        app.buttons["原片"].tap()
        app.buttons["收起设置"].tap()
        expectColor("10-stereo-left",1,x:0.25)
        expectColor("11-stereo-right",2,x:0.75)
        app.buttons["关闭视频"].tap()
        XCTAssertTrue(app.buttons["打开本地视频"].waitForExistence(timeout: 5))
        _ = capture("12-close")
        XCUIDevice.shared.orientation = .portrait
    }
}

extension SmokeTests {
    @MainActor
    func testStereo8K() {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .landscapeLeft
        let app = XCUIApplication()
        app.launchArguments = ["--fixture","--8k"]
        app.launch()
        let pause = app.buttons["暂停"]
        guard pause.waitForExistence(timeout: 12) else {
            _ = capture("8k-load-error")
            print("VRTEST 8K opening \(app.debugDescription.prefix(2400))")
            XCTFail("8K open failed")
            return
        }
        expectColor("8k-start",0)
        pause.tap()
        let bar = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "播放进度")).firstMatch
        XCTAssertTrue(bar.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["播放"].waitForExistence(timeout: 5))
        for (n,x) in [0.8,0.16,0.7,0.25,0.88,0.06,0.65,0.2].enumerated() {
            bar.coordinate(withNormalizedOffset: CGVector(dx: x,dy: 0.5)).tap()
            expectColor("8k-seek-\(n)",x>0.5 ? 1 : 0)
            print("VRTEST 8K position \(bar.value as? String ?? "-")")
        }
        app.buttons["播放"].tap()
        XCTAssertTrue(pause.waitForExistence(timeout: 5))
        let initial = bar.value as? String
        Thread.sleep(forTimeInterval: 2)
        XCTAssertNotEqual(initial,bar.value as? String)
        XCTAssertEqual(app.state,.runningForeground)
        app.buttons["关闭视频"].tap()
        XCTAssertTrue(app.buttons["打开本地视频"].waitForExistence(timeout: 5))
        XCUIDevice.shared.orientation = .portrait
    }
}
