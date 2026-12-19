import SwiftUI
import BotdotShared

/// A bot's mark, painted from what the shared layer says to paint (FigurePaint): the tile in its muted colour with its
/// icon and the ring or dot of its state, or the head with its face and hat. Android's BotFigure draws the same.
struct FigureView: View {
    let drawing: FigurePaint.Drawing

    var body: some View {
        Canvas { context, size in
            FigureView.paint(drawing, in: &context, size: size)
        }
        .accessibilityHidden(true)
    }

    /// Paints [drawing] with its view filling [size], centred, as Android's drawFigure fits it.
    static func paint(_ drawing: FigurePaint.Drawing, in context: inout GraphicsContext, size: CGSize) {
        let v = drawing.view.map { CGFloat($0.floatValue) }
        guard v.count == 4, v[2] > 0, v[3] > 0 else { return }
        let k = min(size.width / v[2], size.height / v[3])
        context.opacity = Double(drawing.opacity)
        context.drawLayer { layer in
            layer.translateBy(x: (size.width - v[2] * k) / 2 - v[0] * k, y: (size.height - v[3] * k) / 2 - v[1] * k)
            layer.scaleBy(x: k, y: k)
            var stack: [GraphicsContext] = []
            var ctx = layer
            for op in drawing.ops {
                switch onEnum(of: op) {
                case .circle(let c):
                    let rect = CGRect(x: CGFloat(c.x - c.r), y: CGFloat(c.y - c.r), width: CGFloat(2 * c.r), height: CGFloat(2 * c.r))
                    let path = Path(ellipseIn: rect)
                    if c.cut {
                        var cut = ctx
                        cut.blendMode = .destinationOut
                        cut.fill(path, with: .color(.black.opacity(Double(c.alpha))))
                    } else if let w = c.stroke {
                        ctx.stroke(path, with: .color(color(c.color, c.alpha)), lineWidth: CGFloat(w.floatValue))
                    } else {
                        ctx.fill(path, with: .color(color(c.color, c.alpha)))
                    }
                case .shape(let s):
                    // Only the first part of the way, as a check drawn bit by bit (the tile's done motion).
                    let path = s.trim < 1 ? shape(s.steps).trimmedPath(from: 0, to: CGFloat(s.trim)) : shape(s.steps)
                    if let w = s.stroke {
                        ctx.stroke(path, with: .color(color(s.color, s.alpha)), style: StrokeStyle(lineWidth: CGFloat(w.floatValue), lineCap: .round, lineJoin: .round))
                    } else {
                        ctx.fill(path, with: .color(color(s.color, s.alpha)))
                    }
                case .roundRect(let r):
                    let rect = CGRect(x: CGFloat(r.x), y: CGFloat(r.y), width: CGFloat(r.width), height: CGFloat(r.height))
                    ctx.fill(Path(roundedRect: rect, cornerRadius: CGFloat(r.radius)), with: .color(color(r.color)))
                case .arc(let a):
                    var path = Path()
                    path.addArc(center: CGPoint(x: CGFloat(a.x), y: CGFloat(a.y)), radius: CGFloat(a.r),
                                startAngle: .degrees(Double(a.start)), endAngle: .degrees(Double(a.start + a.sweep)), clockwise: false)
                    ctx.stroke(path, with: .color(color(a.color, a.alpha)), style: StrokeStyle(lineWidth: CGFloat(a.width), lineCap: .round))
                case .push(let m):
                    stack.append(ctx)
                    ctx.concatenate(CGAffineTransform(a: CGFloat(m.a), b: CGFloat(m.b), c: CGFloat(m.c), d: CGFloat(m.d), tx: CGFloat(m.e), ty: CGFloat(m.f)))
                case .pop:
                    if let last = stack.popLast() { ctx = last }
                }
            }
        }
    }

    private static func color(_ rgb: Int32, _ alpha: Float = 1) -> Color {
        Color(red: Double((rgb >> 16) & 0xff) / 255, green: Double((rgb >> 8) & 0xff) / 255, blue: Double(rgb & 0xff) / 255, opacity: Double(alpha))
    }

    private static func shape(_ steps: [Step]) -> Path {
        var path = Path()
        for s in steps {
            let a = s.at
            func p(_ i: Int32) -> CGPoint { CGPoint(x: CGFloat(a.get(index: i)), y: CGFloat(a.get(index: i + 1))) }
            switch Character(UnicodeScalar(UInt8(truncatingIfNeeded: s.op))) {
            case "M": path.move(to: p(0))
            case "L": path.addLine(to: p(0))
            case "Q": path.addQuadCurve(to: p(2), control: p(0))
            case "C": path.addCurve(to: p(4), control1: p(0), control2: p(2))
            case "Z": path.closeSubpath()
            default: break
            }
        }
        return path
    }
}

/// A bot's mark that moves as Android's BotFigure does (FigureClock.kt): a head blinks, works and waits as its state's
/// movement says, a tile's ring turns, and a tile moves once when its bot's state changes while it is on screen (the
/// first state is just drawn). It asks for frames only while something moves: an idle head between two blinks, or a
/// tile that stands still, asks for none. With Reduce Motion on, as with animations off on Android, each holds its
/// state's still pose, and what a change brings or takes only fades.
struct BotFigureView: View {
    let def: FigureDef
    let color: String?
    let state: String?
    let outfit: Kotlinx_serialization_jsonJsonElement?
    let dark: Bool

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// The change of state this figure saw happen, while its tile moves for it.
    @State private var change: Change?
    /// Whether the mark is moving now: its clock runs only then.
    @State private var running = false

    /// A change of state: the state before, and when it changed (seconds on [BotFigureView.now]'s clock).
    struct Change: Equatable {
        let from: String
        let at: Double
    }

    /// What decides whether the mark moves: its state, the definition and Reduce Motion.
    private struct Motion: Hashable {
        let state: String
        let def: ObjectIdentifier
        let still: Bool
    }

    /// The clock every mark reads: seconds, never going back.
    static func now() -> Double { Date().timeIntervalSinceReferenceDate }

    /// The mark at [seconds] on the clock ([still]: Reduce Motion, so it holds its pose), part of the way through
    /// [change] when it is still moving for it.
    static func drawing(def: FigureDef, color: String?, state: String?, outfit: Kotlinx_serialization_jsonJsonElement?, dark: Bool,
                        seconds: Double, change: Change?, still: Bool) -> FigurePaint.Drawing {
        let moment = change.flatMap { def.moment(from: $0.from, to: def.stateName(state: state), ago: seconds - $0.at, still: still) }
        return FigurePaint.shared.figureAt(def: def, color: color, state: state, outfit: outfit, dark: dark,
                                         seconds: still ? nil : KotlinDouble(value: seconds), moment: moment)
    }

    var body: some View {
        TimelineView(.animation(paused: !running && change == nil)) { timeline in
            // While nothing moves the time is now, not the last frame's: a head holds where its clock says it rests.
            let seconds = running || change != nil ? timeline.date.timeIntervalSinceReferenceDate : BotFigureView.now()
            FigureView(drawing: BotFigureView.drawing(def: def, color: color, state: state, outfit: outfit, dark: dark,
                                                      seconds: seconds, change: change, still: reduceMotion))
        }
        .onChange(of: state) { old, new in
            // A change to what is drawn as the same state moves nothing, as on Android.
            guard FigurePaint.shared.changeSeconds(def: def) > 0, def.stateName(state: old) != def.stateName(state: new) else { return }
            change = Change(from: def.stateName(state: old), at: BotFigureView.now())
        }
        .task(id: change) {
            // The change's move ends by itself: then the tile is drawn as it stands.
            guard let c = change else { return }
            let left = FigurePaint.shared.changeSeconds(def: def) - (BotFigureView.now() - c.at)
            if left > 0 { try? await Task.sleep(for: .seconds(left)) }
            if !Task.isCancelled, change == c { change = nil }
        }
        .task(id: Motion(state: def.stateName(state: state), def: ObjectIdentifier(def), still: reduceMotion)) {
            running = false
            guard !reduceMotion, FigurePaint.shared.moves(def: def, state: state) else { return }
            // A tile's ring turns all the time; a head moves stretch by stretch (FigureDef.nextMove), still between them.
            guard def.tile == nil else { running = true; return }
            let early = 0.05 // awake a frame or two before it moves, so the clock runs when it does
            while !Task.isCancelled {
                guard let next = def.nextMove(state: state, seconds: BotFigureView.now()),
                      let wait = next.first?.doubleValue, let run = next.second?.doubleValue else { running = false; return }
                if wait > early {
                    running = false
                    try? await Task.sleep(for: .seconds(wait - early))
                }
                running = true
                try? await Task.sleep(for: .seconds(max(min(wait, early) + run, 0.001)))
            }
        }
    }
}
