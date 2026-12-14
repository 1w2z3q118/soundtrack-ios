import UIKit
import Capacitor
import AVFoundation
import MediaPlayer

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // 让 App 在后台/锁屏后继续播放 WebView 里的 <audio>
        configureAudioSession()
        // 锁屏与控制中心的播放/暂停/上下首 -> 回调前端 window.Native
        setupRemoteCommands()
        return true
    }

    // MARK: - 音频会话

    private func configureAudioSession() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try session.setActive(true)
        } catch {
            NSLog("[声轨] AVAudioSession 配置失败: \(error.localizedDescription)")
        }
    }

    // MARK: - 锁屏 / 控制中心遥控

    private func setupRemoteCommands() {
        let center = MPRemoteCommandCenter.shared()

        center.playCommand.addTarget { [weak self] _ in
            self?.evalJS("window.Native && Native.toggle && Native.toggle()")
            return .success
        }
        center.pauseCommand.addTarget { [weak self] _ in
            self?.evalJS("window.Native && Native.toggle && Native.toggle()")
            return .success
        }
        center.togglePlayPauseCommand.addTarget { [weak self] _ in
            self?.evalJS("window.Native && Native.toggle && Native.toggle()")
            return .success
        }
        center.nextTrackCommand.addTarget { [weak self] _ in
            self?.evalJS("window.Native && Native.next && Native.next()")
            return .success
        }
        center.previousTrackCommand.addTarget { [weak self] _ in
            self?.evalJS("window.Native && Native.prev && Native.prev()")
            return .success
        }
    }

    /// 把原生遥控事件送进 Capacitor 的 WKWebView
    private func evalJS(_ script: String) {
        guard let vc = window?.rootViewController as? CAPBridgeViewController else {
            // 少数模板会包一层导航控制器，向下找一次
            if let nav = window?.rootViewController as? UINavigationController,
               let cap = nav.viewControllers.first(where: { $0 is CAPBridgeViewController }) as? CAPBridgeViewController {
                cap.bridge?.eval(js: script)
            }
            return
        }
        vc.bridge?.eval(js: script)
    }

    // MARK: - 生命周期（保留 Capacitor 默认处理）

    func applicationWillResignActive(_ application: UIApplication) {
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        configureAudioSession()
    }

    func applicationWillTerminate(_ application: UIApplication) {
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
