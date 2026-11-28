import UIKit
import WebKit

/// A bar to choose who reads the pencil, and the harness page under it.
final class RigViewController: UIViewController, WKNavigationDelegate {
	let pencil = Pencil()
	private var webView: WKWebView!
	private let status = UILabel()

	override func viewDidLoad() {
		super.viewDidLoad()
		view.backgroundColor = .systemBackground

		let config = WKWebViewConfiguration()
		if let url = Bundle.main.url(forResource: "rig", withExtension: "js"), let source = try? String(contentsOf: url, encoding: .utf8) {
			config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
		}
		drawAtFullRate(config.preferences)
		webView = WKWebView(frame: .zero, configuration: config)
		webView.navigationDelegate = self
		// Safari on the Mac can open the page's console: Develop menu, then the iPad.
		webView.isInspectable = true
		// The page must sit still, so that a point of the web view is a css px of the page. The notebook scrolls inside it.
		webView.scrollView.isScrollEnabled = false
		webView.scrollView.bounces = false
		webView.scrollView.contentInsetAdjustmentBehavior = .never
		pencil.webView = webView

		let hover = UIHoverGestureRecognizer(target: pencil, action: #selector(Pencil.hover(_:)))
		hover.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
		webView.addGestureRecognizer(hover)

		let choice = UISegmentedControl(items: ["Exact", "Rounded like Safari", "Safari's own"])
		choice.selectedSegmentIndex = pencil.reading.rawValue
		choice.addTarget(self, action: #selector(chose(_:)), for: .valueChanged)

		status.font = .preferredFont(forTextStyle: .footnote)
		status.textColor = .secondaryLabel
		status.text = "Write something"
		status.setContentHuggingPriority(.defaultLow, for: .horizontal)
		status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
		pencil.report = { [weak self] line in self?.status.text = line }

		let reload = UIButton(type: .system)
		reload.setTitle("Start again", for: .normal)
		reload.addTarget(self, action: #selector(load), for: .touchUpInside)

		let save = UIButton(type: .system)
		save.setTitle("Save log", for: .normal)
		save.addTarget(self, action: #selector(saveLog), for: .touchUpInside)

		let bar = UIStackView(arrangedSubviews: [choice, status, save, reload])
		bar.axis = .horizontal
		bar.spacing = 16
		bar.alignment = .center
		bar.isLayoutMarginsRelativeArrangement = true
		bar.layoutMargins = UIEdgeInsets(top: 6, left: 12, bottom: 6, right: 12)

		for v in [bar, webView!] as [UIView] {
			v.translatesAutoresizingMaskIntoConstraints = false
			view.addSubview(v)
		}
		let safe = view.safeAreaLayoutGuide
		NSLayoutConstraint.activate([
			bar.topAnchor.constraint(equalTo: safe.topAnchor),
			bar.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
			bar.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
			webView.topAnchor.constraint(equalTo: bar.bottomAnchor),
			webView.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
			webView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
			webView.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
		])

		load()
	}

	/// A web view in an app draws 60 times a second even on a 120 Hz screen, by a WebKit setting
	/// ("prefer page rendering updates near 60 fps") that has no public switch. This turns it off
	/// through WebKit's private list of features. Good enough for a test rig; not for an app that ships.
	private func drawAtFullRate(_ preferences: WKPreferences) {
		let list = Selector(("_features"))
		let set = Selector(("_setEnabled:forFeature:"))
		guard WKPreferences.responds(to: list), preferences.responds(to: set),
			let features = WKPreferences.perform(list)?.takeUnretainedValue() as? [NSObject]
		else { return }
		typealias Setter = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
		let setter = unsafeBitCast(preferences.method(for: set), to: Setter.self)
		for feature in features {
			guard let key = feature.value(forKey: "key") as? String else { continue }
			if key == "PreferPageRenderingUpdatesNear60FPSEnabled" { setter(preferences, set, false, feature) }
			// For the Xcode console: anything WebKit has a switch for that sounds like the pencil's roll.
			if key.range(of: "twist|pencil|stylus", options: [.regularExpression, .caseInsensitive]) != nil {
				print("WebKit feature:", key, feature.value(forKey: "defaultValue") ?? "?")
			}
		}
	}

	/// The harness as it was when the app was built: web/dev/harness.html, with web/styles.css beside dev.
	@objc private func load() {
		guard let root = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true),
			var page = URLComponents(url: root.appendingPathComponent("dev/harness.html"), resolvingAgainstBaseURL: false)
		else { return }
		page.query = "hud=1"
		guard let url = page.url, FileManager.default.fileExists(atPath: url.path) else {
			status.text = "The harness is not in the app. Run npm run harness, then build again."
			return
		}
		webView.loadFileURL(url, allowingReadAccessTo: root)
	}

	/// Write what the pencil did and what the web view said about it, side by side, to a file in
	/// the app's Documents (Files, On My iPad, Foolscap rig), and start both lists afresh.
	@objc private func saveLog() {
		webView.evaluateJavaScript("__rig.log()") { [weak self] result, error in
			guard let self else { return }
			guard let page = result as? String else {
				self.status.text = "No log: \(error?.localizedDescription ?? "the page gave nothing")"
				return
			}
			let seen = self.pencil.seen
			let text = "{\"reading\":\(self.pencil.reading.rawValue),\"seen\":[\(seen.joined(separator: ","))],\"page\":\(page)}"
			let stamp = DateFormatter()
			stamp.dateFormat = "HHmmss"
			let name = "rig-\(stamp.string(from: Date())).json"
			do {
				let folder = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
				try text.write(to: folder.appendingPathComponent(name), atomically: true, encoding: .utf8)
				self.pencil.forget()
				self.status.text = "Saved \(name): \(seen.count) pencil samples"
			} catch {
				self.status.text = "Could not save: \(error.localizedDescription)"
			}
		}
	}

	@objc private func chose(_ control: UISegmentedControl) {
		pencil.reading = Reading(rawValue: control.selectedSegmentIndex) ?? .exact
	}

	// A page loaded afresh starts with the shell telling; say again who reads the pencil.
	func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
		let reading = pencil.reading
		pencil.reading = reading
	}
}
