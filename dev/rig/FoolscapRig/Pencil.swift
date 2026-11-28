import UIKit
import WebKit

/// Who reads the pencil.
enum Reading: Int {
	/// The shell, at the precision the iPad gives a native app
	case exact
	/// The shell, with every position rounded to half a point first, as Safari gives them
	case rounded
	/// The web view's own pointer events. The control: it should feel the same as `rounded`.
	case safari
}

/// Reads the Apple Pencil and tells the page: foolscap.pen() by way of rig.js.
final class Pencil: NSObject {
	weak var webView: WKWebView?
	/// Called about once a second while writing, with a line for the bar
	var report: ((String) -> Void)?

	var reading: Reading = .exact {
		didSet {
			stroke = nil
			run("__rig.tell(\(reading == .safari ? "false" : "true"))")
		}
	}

	/// The touch being told, and whether its positions are rounded. Fixed when it lands.
	private var stroke: (touch: UITouch, rounded: Bool)?

	// What the pencil has given lately, for the bar
	private var count = 0
	private var between = 0
	/// Seconds the pencil has spent on the glass since the last report, and the time of its last sample
	private var writing: TimeInterval = 0
	private var last: TimeInterval?

	/// Every pencil sample seen, whoever is reading the pencil, for laying beside what the web
	/// view said. Rows: phase (0 down, 1 move, 2 up, 3 cancel), x, y in points of the web view,
	/// force 0 to 1, time in ms since the iPad started, and which of these the iPad was still guessing.
	private(set) var seen: [String] = []

	func forget() { seen.removeAll() }

	private func note(_ phase: Int, _ event: UIEvent, _ touch: UITouch, in webView: WKWebView) {
		guard seen.count < 200_000 else { return }
		for s in event.coalescedTouches(for: touch) ?? [touch] {
			let p = s.preciseLocation(in: webView)
			let force = s.maximumPossibleForce > 0 ? s.force / s.maximumPossibleForce : 0
			seen.append(String(format: "%d,%.4f,%.4f,%.4f,%.3f,%d", phase, p.x, p.y, force, s.timestamp * 1000, s.estimatedProperties.rawValue))
		}
	}

	/// Called by the window with every touch event, before the web view gets it.
	func see(_ event: UIEvent) {
		guard let webView, let touches = event.allTouches else { return }
		for touch in touches where touch.type == .pencil {
			switch touch.phase {
			case .began: note(0, event, touch, in: webView)
			case .moved: note(1, event, touch, in: webView)
			case .ended: note(2, event, touch, in: webView)
			case .cancelled: note(3, event, touch, in: webView)
			default: break
			}
			switch touch.phase {
			case .began:
				guard reading != .safari, stroke == nil, touch.view?.isDescendant(of: webView) == true else { continue }
				stroke = (touch, reading == .rounded)
				tell("down", event, touch)
			case .moved:
				guard stroke?.touch === touch else { continue }
				tell("move", event, touch)
			case .ended:
				guard stroke?.touch === touch else { continue }
				tell("up", event, touch)
				stroke = nil
			case .cancelled:
				guard stroke?.touch === touch else { continue }
				tell("cancel", event, touch)
				stroke = nil
			default:
				break
			}
		}
	}

	/// The pencil above the glass.
	@objc func hover(_ hover: UIHoverGestureRecognizer) {
		guard let webView, reading != .safari, stroke == nil else { return }
		guard hover.state == .began || hover.state == .changed else { return }
		let p = hover.location(in: webView)
		var roll: CGFloat = 0
		if #available(iOS 17.5, *) { roll = hover.rollAngle }
		let flat = sample(p, force: 0, time: ProcessInfo.processInfo.systemUptime)
		send("hover", flat, up: hover.altitudeAngle, round: hover.azimuthAngle(in: webView), roll: roll, rounded: reading == .rounded)
	}

	private func tell(_ kind: String, _ event: UIEvent, _ touch: UITouch) {
		guard let webView, let stroke else { return }
		// Everything the pencil reported since the last event, oldest first; usually two at 240 a second.
		let samples = event.coalescedTouches(for: touch) ?? [touch]
		var flat: [String] = []
		for s in samples {
			let p = s.preciseLocation(in: webView)
			let force = s.maximumPossibleForce > 0 ? s.force / s.maximumPossibleForce : 0.5
			flat += sample(p, force: min(1, max(0, force)), time: s.timestamp)
			// Time between strokes is not counted, or lifting the pencil would look like a slow pencil.
			if kind != "down", let last, s.timestamp > last {
				writing += s.timestamp - last
				count += 1
			}
			last = s.timestamp
			if kind == "down" { continue }
			if abs(p.x * 2 - (p.x * 2).rounded()) > 0.01 || abs(p.y * 2 - (p.y * 2).rounded()) > 0.01 { between += 1 }
		}
		var roll: CGFloat = 0
		if #available(iOS 17.5, *) { roll = touch.rollAngle }
		send(kind, flat, up: touch.altitudeAngle, round: touch.azimuthAngle(in: webView), roll: roll, rounded: stroke.rounded)
		tally()
	}

	/// x, y in points of the web view (css px of the page), force 0 to 1, time in ms since the iPad started.
	private func sample(_ p: CGPoint, force: CGFloat, time: TimeInterval) -> [String] {
		[String(format: "%.4f", p.x), String(format: "%.4f", p.y), String(format: "%.4f", force), String(format: "%.3f", time * 1000)]
	}

	private func send(_ kind: String, _ flat: [String], up: CGFloat, round: CGFloat, roll: CGFloat, rounded: Bool) {
		// Roll comes in radians, either way round; the page takes degrees from 0 to 360.
		var degrees = (roll * 180 / .pi).truncatingRemainder(dividingBy: 360)
		if degrees < 0 { degrees += 360 }
		let hold = String(format: "{up:%.4f,round:%.4f,roll:%.2f,rounded:%@}", up, round, degrees, rounded ? "true" : "false")
		run("__rig.pen('\(kind)',[\(flat.joined(separator: ","))],\(hold))")
	}

	private func run(_ script: String) {
		webView?.evaluateJavaScript(script) { [weak self] _, error in
			if let error { self?.report?("The page refused: \(error.localizedDescription)") }
		}
	}

	private func tally() {
		guard writing >= 1, count > 0 else { return }
		let rate = Int((Double(count) / writing).rounded())
		let share = Int((Double(between) / Double(count) * 100).rounded())
		report?("On the glass the pencil gave \(rate) positions a second; \(share)% were finer than Safari's half points")
		count = 0
		between = 0
		writing = 0
	}
}
