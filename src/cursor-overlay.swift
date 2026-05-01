#!/usr/bin/env swift

// Custom Cursor Overlay for macOS
// This creates a software cursor by hiding the system cursor
// and displaying a custom image that follows the mouse.
//
// Compile: swiftc -O -o CursorOverlay cursor-overlay.swift -framework Cocoa -framework CoreGraphics
// Run: ./CursorOverlay

import Cocoa
import CoreGraphics

// MARK: - Cursor Window

class CursorWindow: NSWindow {
    init(size: CGFloat) {
        let frame = NSRect(x: 0, y: 0, width: size, height: size)
        super.init(
            contentRect: frame,
            styleMask: .borderless,
            backing: .buffered,
            defer: false
        )

        // Make window float above everything
        self.level = .screenSaver + 1
        self.isOpaque = false
        self.backgroundColor = .clear
        self.ignoresMouseEvents = true
        self.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        self.hasShadow = false
    }
}

// MARK: - Cursor Image View

class CursorImageView: NSImageView {
    override var mouseDownCanMoveWindow: Bool { false }

    override func draw(_ dirtyRect: NSRect) {
        NSGraphicsContext.current?.imageInterpolation = .high
        super.draw(dirtyRect)
    }
}

// MARK: - App Delegate

class AppDelegate: NSObject, NSApplicationDelegate {
    var cursorWindow: CursorWindow!
    var cursorImageView: CursorImageView!
    var statusItem: NSStatusItem?
    var isActive = true
    var cursorSize: CGFloat = 48
    var hotspotX: CGFloat = 0
    var hotspotY: CGFloat = 0
    var eventMonitor: Any?
    var displayLink: CVDisplayLink?
    var lastMouseLocation: NSPoint = .zero

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Load configuration
        loadConfig()

        // Load cursor image
        guard let image = loadCursorImage() else {
            showError("Could not load cursor.png")
            NSApp.terminate(nil)
            return
        }

        // Create cursor window
        cursorWindow = CursorWindow(size: cursorSize)

        // Create image view
        cursorImageView = CursorImageView(frame: NSRect(x: 0, y: 0, width: cursorSize, height: cursorSize))
        cursorImageView.image = image
        cursorImageView.imageScaling = .scaleProportionallyUpOrDown
        cursorWindow.contentView = cursorImageView

        // Setup menu bar
        setupMenuBar()

        // Start cursor tracking
        startTracking()

        // Hide system cursor
        hideCursor()

        // Show our cursor window
        cursorWindow.orderFrontRegardless()

        // Initial position
        updateCursorPosition()

        print("✅ Custom cursor active!")
        print("   Look for the cursor icon in your menu bar to quit.")
    }

    func loadConfig() {
        // Try to load config from same directory as executable
        let execPath = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        let configPath = execPath.appendingPathComponent("cursor-config.txt")

        if let config = try? String(contentsOf: configPath, encoding: .utf8) {
            let lines = config.components(separatedBy: .newlines)
            for line in lines {
                let parts = line.split(separator: "=")
                if parts.count == 2 {
                    let key = parts[0].trimmingCharacters(in: .whitespaces)
                    let value = parts[1].trimmingCharacters(in: .whitespaces)

                    switch key {
                    case "size":
                        cursorSize = CGFloat(Double(value) ?? 48)
                    case "hotspotX":
                        hotspotX = CGFloat(Double(value) ?? 0)
                    case "hotspotY":
                        hotspotY = CGFloat(Double(value) ?? 0)
                    default:
                        break
                    }
                }
            }
        }
    }

    func loadCursorImage() -> NSImage? {
        let execPath = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent()
        let imagePath = execPath.appendingPathComponent("cursor.png")

        guard FileManager.default.fileExists(atPath: imagePath.path) else {
            print("❌ cursor.png not found at: \(imagePath.path)")
            return nil
        }

        return NSImage(contentsOf: imagePath)
    }

    func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)

        if let button = statusItem?.button {
            button.image = NSImage(systemSymbolName: "cursorarrow.rays", accessibilityDescription: "Custom Cursor")
        }

        let menu = NSMenu()

        let activeItem = NSMenuItem(title: "Custom Cursor Active", action: nil, keyEquivalent: "")
        activeItem.isEnabled = false
        menu.addItem(activeItem)

        menu.addItem(NSMenuItem.separator())

        let toggleItem = NSMenuItem(title: "Pause", action: #selector(toggleCursor), keyEquivalent: "p")
        toggleItem.target = self
        menu.addItem(toggleItem)

        menu.addItem(NSMenuItem.separator())

        let quitItem = NSMenuItem(title: "Quit & Restore Cursor", action: #selector(quit), keyEquivalent: "q")
        quitItem.target = self
        menu.addItem(quitItem)

        statusItem?.menu = menu
    }

    func startTracking() {
        // Use event monitor for mouse movement
        eventMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged]) { [weak self] event in
            self?.updateCursorPosition()
        }

        // Also use a timer for smooth updates
        Timer.scheduledTimer(withTimeInterval: 1.0/120.0, repeats: true) { [weak self] _ in
            self?.updateCursorPosition()
        }
    }

    func updateCursorPosition() {
        guard isActive else { return }

        let mouseLocation = NSEvent.mouseLocation

        // Only update if mouse moved
        guard mouseLocation != lastMouseLocation else { return }
        lastMouseLocation = mouseLocation

        // Get screen with mouse
        guard let screen = NSScreen.screens.first(where: { NSMouseInRect(mouseLocation, $0.frame, false) }) else { return }

        // Calculate window position (accounting for hotspot)
        let x = mouseLocation.x - hotspotX
        let y = mouseLocation.y - (cursorSize - hotspotY) // Flip Y for hotspot

        // Move cursor window
        cursorWindow.setFrameOrigin(NSPoint(x: x, y: y))
    }

    func hideCursor() {
        CGDisplayHideCursor(CGMainDisplayID())

        // Keep hiding (some apps unhide it)
        Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            if self?.isActive == true {
                CGDisplayHideCursor(CGMainDisplayID())
            }
        }
    }

    func showCursor() {
        CGDisplayShowCursor(CGMainDisplayID())
    }

    @objc func toggleCursor() {
        isActive.toggle()

        if isActive {
            hideCursor()
            cursorWindow.orderFrontRegardless()
            statusItem?.menu?.item(at: 2)?.title = "Pause"
        } else {
            showCursor()
            cursorWindow.orderOut(nil)
            statusItem?.menu?.item(at: 2)?.title = "Resume"
        }
    }

    @objc func quit() {
        showCursor()
        if let monitor = eventMonitor {
            NSEvent.removeMonitor(monitor)
        }
        NSApp.terminate(nil)
    }

    func showError(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "Cursor Error"
        alert.informativeText = message
        alert.alertStyle = .critical
        alert.runModal()
    }

    func applicationWillTerminate(_ notification: Notification) {
        showCursor()
    }
}

// MARK: - Main

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
