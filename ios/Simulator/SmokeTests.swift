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
        if label != "02-picker" {
            let scale = 360 / max(image.size.width,image.size.height)
            let size = CGSize(width:image.size.width*scale, height:image.size.height*scale)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            let thumb = UIGraphicsImageRenderer(size:size,format:format).image { _ in
                image.draw(in:CGRect(origin:.zero,size:size))
            }
            if let data = thumb.jpegData(compressionQuality:0.62) {
                print("VRSHOT " + label + " " + data.base64EncodedString())
            }
        }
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
        Thread.sleep(forTimeInterval: 2)
        _ = capture("02-picker")
        XCTAssertTrue(app.state == .runningForeground)
        XCTAssertFalse(open.isHittable)
        app.terminate()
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
        for (n,x) in [0.8,0.16,0.7,0.25].enumerated() {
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
