import UIKit

// The native test rig: the dev harness in a web view, with the Apple Pencil read natively
// and told to the page at full precision. See dev/HANDOVER.md, "The native test rig".

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
	func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
		let config = UISceneConfiguration(name: nil, sessionRole: session.role)
		config.delegateClass = SceneDelegate.self
		return config
	}
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
	var window: UIWindow?

	func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
		guard let scene = scene as? UIWindowScene else { return }
		let rig = RigViewController()
		let window = RigWindow(windowScene: scene)
		window.pencil = rig.pencil
		window.rootViewController = rig
		window.makeKeyAndVisible()
		self.window = window
	}
}

/// Every touch passes through here before any view or gesture recognizer sees it, so the
/// pencil can be read without taking part in the web view's own gesture handling.
final class RigWindow: UIWindow {
	weak var pencil: Pencil?

	override func sendEvent(_ event: UIEvent) {
		if event.type == .touches { pencil?.see(event) }
		super.sendEvent(event)
	}
}
