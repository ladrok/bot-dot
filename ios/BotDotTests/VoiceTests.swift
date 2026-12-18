import SwiftUI
import XCTest
import BotdotShared
@testable import BotDot

/// The voice conversation on the iPhone (#2334): a bot's chat and the Chief's have one, its button waits for botdot to
/// offer it and a key to be saved, and its bar draws.
@MainActor
final class VoiceTests: XCTestCase {
    func testBothChatsHaveAVoiceConversationThatIsNotOfferedUntilBotdotSaysSo() {
        let home = HomeStore(api: unreachableApi())
        let chat = ChatModel(home: home, botId: "b1")
        XCTAssertNotNil(chat.voice)
        XCTAssertNotNil(ChiefModel(home: home).voice)
        XCTAssertFalse(chat.voice?.offered ?? true, "no button before botdot's features and the key are known")
        XCTAssertFalse(home.voice.offered())
        XCTAssertNil(chat.voice?.bar, "no conversation goes")
    }

    func testTheBarDrawsEachMode() {
        for bar in [VoiceBar(mode: .listening, caption: "Plan my", muted: false, open: true),
                    VoiceBar(mode: .speaking, caption: "", muted: false, open: true),
                    VoiceBar(mode: .thinking, caption: "", muted: true, open: true)] {
            XCTAssertNotNil(ImageRenderer(content: VoiceBarView(bar: bar, onMute: {}, onHangUp: {}).frame(width: 360)).cgImage)
        }
        XCTAssertEqual(VoiceBar(mode: .thinking, caption: "", muted: true, open: true).label, "Muted")
    }
}
