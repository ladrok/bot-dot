import SwiftUI
import GameController
import BotdotShared

// An iPad's hardware keyboard on Home (#2437), as the Android app's (MainActivity.dispatchKeyEvent, KeypadKeys): from 840
// points, where the list stands left of the main panel (Keypad.Home.PANEL), the digits 1 to 9 open the key they belong to,
// Esc opens the Chief's chat and Ctrl+K puts the owner in the search box. A text field that has focus keeps every press
// but Esc and Ctrl+K, so "3 pm" stays in a message; Tab is left alone, as on Android. What a press does is the shared
// HomeState.press (Keypad.action) and which key a digit opens HomeState.digits; this file only hands the presses to them.

extension EnvironmentValues {
    /// The list's rows show their digits: a hardware keyboard is attached and its digits open the rows (HomeState.digitOf).
    @Entry var keypadDigits = false
}

extension View {
    /// Home answers a hardware keyboard while [on] (the list and one main panel): [open] a key, [chief] the Chief's chat,
    /// [search] the search box. [searching]: what the search found stands in the keys' place, and no digit opens one.
    func hardwareKeys(on: Bool, state: HomeState?, searching: Bool, open: @escaping (KeypadKey) -> Void,
                      chief: @escaping () -> Void, search: @escaping () -> Void) -> some View {
        modifier(HardwareKeys(on: on, state: state, searching: searching, open: open, chief: chief, search: search))
    }
}

private struct HardwareKeys: ViewModifier {
    let on: Bool
    let state: HomeState?
    let searching: Bool
    let open: (KeypadKey) -> Void
    let chief: () -> Void
    let search: () -> Void
    @State private var attached = GCKeyboard.coalesced != nil
    /// A text field or text view has focus (the message box, the search box).
    @State private var typing = false

    func body(content: Content) -> some View {
        content
            .environment(\.keypadDigits, on && attached)
            .background { if on, let state { presses(state) } }
            .onAppear { typing = Responder.field != nil }
            .onReceive(NotificationCenter.default.publisher(for: .GCKeyboardDidConnect)) { _ in attached = true }
            .onReceive(NotificationCenter.default.publisher(for: .GCKeyboardDidDisconnect)) { _ in attached = GCKeyboard.coalesced != nil }
            .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidBeginEditingNotification)) { _ in typing = true }
            .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { _ in typing = true }
            .onReceive(NotificationCenter.default.publisher(for: UITextField.textDidEndEditingNotification)) { _ in typing = false }
            .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidEndEditingNotification)) { _ in typing = false }
    }

    /// One unseen button per press the shared rule answers now: a press it leaves alone is not taken, so a text field gets it.
    /// Their names are what the keyboard's shortcut list shows while ⌘ is held.
    private func presses(_ state: HomeState) -> some View {
        ZStack {
            ForEach(1...9, id: \.self) { n in
                if let key = state.digits[KotlinInt(int: Int32(n))], opens(state.press(key: "\(n)", ctrl: false, typing: typing, searching: searching)) {
                    Button(KeypadKeyName.of(key)) {
                        // A field the editing notifications did not tell of (a web page's): the digit is typed in it, not taken.
                        if let field = Responder.field { field.insertText("\(n)") } else { open(key) }
                    }
                        .keyboardShortcut(KeyEquivalent(Character("\(n)")), modifiers: [])
                }
            }
            if case .chief = onEnum(of: state.press(key: "Escape", ctrl: false, typing: typing, searching: searching)) {
                Button(state.chiefName) {
                    // Out of the message box it was typed in, as Android's.
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                    chief()
                }
                .keyboardShortcut(.escape, modifiers: [])
            }
            if case .search = onEnum(of: state.press(key: "K", ctrl: true, typing: typing, searching: searching)) {
                Button(tr("Search"), action: search).keyboardShortcut("k", modifiers: .control)
            }
        }
        .frame(width: 0, height: 0)
        .opacity(0)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private func opens(_ action: KeypadAction) -> Bool {
        if case .open = onEnum(of: action) { return true }
        return false
    }
}

/// The text input with a caret in it now, which a typed character goes to (Android's onCheckIsTextEditor): a text field, a
/// text view, a web page's field; nil for none. A web page tapped outside its fields keeps the focus with no caret: not one.
@MainActor
enum Responder {
    private static weak var found: UIResponder?

    static var field: UIKeyInput? {
        found = nil
        UIApplication.shared.sendAction(#selector(UIResponder.botdotReportFirstResponder), to: nil, from: nil, for: nil)
        switch found {
        case let f as UITextField: return f
        case let v as UITextView: return v.isEditable ? v : nil
        case let t as UITextInput: return t.selectedTextRange?.isEmpty == true ? t : nil
        default: return nil
        }
    }

    fileprivate static func set(_ r: UIResponder) { found = r }
}

private extension UIResponder {
    @objc func botdotReportFirstResponder() { Responder.set(self) }
}

/// A key's name: its bot's or its group's.
enum KeypadKeyName {
    static func of(_ key: KeypadKey) -> String {
        switch onEnum(of: key) {
        case .ofBot(let k): k.bot.name
        case .ofGroup(let k): k.group.name
        }
    }
}
