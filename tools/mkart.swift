import Cocoa

// 画 DMG 背景：窗口内容区 540×380 pt，出 1x 和 @2x 两张（electron-builder 看见同目录的 @2x
// 会用 tiffutil 拼成一张 retina tiff）。App 图标不在这儿画——图标改用 build/source-icon.jpg，走 mkicon.swift。
// 用法: swift mkart.swift <输出目录>

let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."
let W = 540.0, H = 380.0

func canvas(_ w: Int, _ h: Int, _ body: (CGContext) -> Void) -> NSBitmapImageRep {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
    let ctx = NSGraphicsContext(bitmapImageRep: rep)!.cgContext
    body(ctx)
    return rep
}

func save(_ rep: NSBitmapImageRep, _ name: String) {
    let url = URL(fileURLWithPath: outDir + "/" + name)
    try! rep.representation(using: .png, properties: [:])!.write(to: url)
    print("写了 \(url.path) \(rep.pixelsWide)×\(rep.pixelsHigh)")
}

func rgb(_ r: Double, _ g: Double, _ b: Double, _ a: Double = 1) -> NSColor {
    NSColor(red: r, green: g, blue: b, alpha: a)
}

// 五色盘：青 / 紫 / 玫 / 橙 / 黄绿（原来那支墨绿留着当其中一色，跟启动页同一套线条语言）
let teal = rgb(0.31, 0.82, 0.77)
let violet = rgb(0.66, 0.56, 0.98)
let rose = rgb(0.96, 0.46, 0.72)
let amber = rgb(0.99, 0.76, 0.44)
let olive = rgb(0.77, 0.80, 0.47)
let hues = [teal, violet, rose, amber, olive]
let paper = rgb(0.94, 0.95, 0.93)          // 标题用暖白，别再跟背景同一个色相
let dim = rgb(0.72, 0.76, 0.78, 0.80)

func text(_ s: String, _ x: CGFloat, _ y: CGFloat, size: CGFloat, color: NSColor, align: NSTextAlignment = .left, weight: NSFont.Weight = .regular, in ctx: CGContext) {
    let p = NSMutableParagraphStyle(); p.alignment = align
    let a = NSAttributedString(string: s, attributes: [
        .font: NSFont.systemFont(ofSize: size, weight: weight),
        .foregroundColor: color, .paragraphStyle: p])
    let tctx = NSGraphicsContext(cgContext: ctx, flipped: false)
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = tctx
    let w = a.size().width
    let ox = align == .center ? x - w / 2 : x
    a.draw(at: NSPoint(x: ox, y: y))
    NSGraphicsContext.restoreGraphicsState()
}

func radial(_ ctx: CGContext, _ cx: Double, _ cy: Double, _ r: Double, _ color: NSColor) {
    let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
        colors: [color.cgColor, color.withAlphaComponent(0).cgColor] as CFArray, locations: [0, 1])!
    ctx.drawRadialGradient(g, startCenter: CGPoint(x: cx, y: cy), startRadius: 0,
        endCenter: CGPoint(x: cx, y: cy), endRadius: r, options: [.drawsAfterEndLocation])
}

func linear(_ ctx: CGContext, _ from: CGPoint, _ to: CGPoint, _ colors: [NSColor]) {
    let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
        colors: colors.map { $0.cgColor } as CFArray,
        locations: colors.indices.map { CGFloat($0) / CGFloat(colors.count - 1) })!
    ctx.drawLinearGradient(g, start: from, end: to, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
}

// ── 版面（CG 原点在左下、y 往上；dmg.contents 的 y 从内容区顶上量，换算＝380 − y）──
// 图标位 contents y=120、iconSize 80 → 图标本体占 CG 180..260。Finder 会在图标下面自己画名字
// （iconTextSize 13 → 大约到 CG 158），所以文字只放进 ≥268 或 ≤150 的两条带里，绝不跟系统标签抢地方。
func drawDmgBg(_ ctx: CGContext) {
    // 底色：偏冷的深墨，四角各浇一盏不同色相的洗光
    ctx.setFillColor(rgb(0.045, 0.058, 0.070).cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
    radial(ctx, 40, 356, 320, teal.withAlphaComponent(0.30))
    radial(ctx, 508, 352, 320, violet.withAlphaComponent(0.28))
    radial(ctx, 26, 30, 300, rose.withAlphaComponent(0.22))
    radial(ctx, 512, 26, 300, amber.withAlphaComponent(0.24))
    radial(ctx, 270, 220, 210, olive.withAlphaComponent(0.10))   // 图标行后面垫一点暖底

    // 外框：一条五彩的边（描边转成路径再刷渐变）
    let frame = CGRect(x: 14, y: 14, width: W - 28, height: H - 28)
    ctx.saveGState()
    ctx.addPath(CGPath(roundedRect: frame, cornerWidth: 12, cornerHeight: 12, transform: nil))
    ctx.replacePathWithStrokedPath()
    ctx.clip()
    linear(ctx, CGPoint(x: 14, y: 366), CGPoint(x: 526, y: 14), [teal, violet, rose, amber, olive])
    ctx.restoreGState()

    // 图标行上方一条虚地平线 + 汇聚透视线（每根换一色）
    ctx.saveGState(); ctx.setLineWidth(1); ctx.setLineDash(phase: 0, lengths: [6, 4])
    ctx.setStrokeColor(dim.withAlphaComponent(0.45).cgColor)
    ctx.move(to: CGPoint(x: 30, y: 268)); ctx.addLine(to: CGPoint(x: 510, y: 268)); ctx.strokePath()
    ctx.restoreGState()
    ctx.setLineDash(phase: 0, lengths: [])
    for i in 0...8 {
        let x = 40.0 + Double(i) * 57.5
        ctx.setLineWidth(1)
        ctx.setStrokeColor(hues[i % hues.count].withAlphaComponent(0.34).cgColor)
        ctx.move(to: CGPoint(x: x, y: 268))
        ctx.addLine(to: CGPoint(x: 270 + (x - 270) * 0.42, y: 300))
        ctx.strokePath()
    }

    text("督导的软件", 270, 306, size: 30, color: paper, align: .center, weight: .semibold, in: ctx)
    text("12 个项目 · 后室 / 电路工作台 / 围棋 / 格式炼金台 …", 270, 284, size: 12.5, color: dim, align: .center, in: ctx)

    // 拖放箭头：图标位 x 155 / 385，本体 CG 180..260 → 中线 220；两端留空别压图标
    ctx.setLineWidth(2); ctx.setStrokeColor(amber.withAlphaComponent(0.75).cgColor)
    ctx.setLineDash(phase: 0, lengths: [6, 5])
    ctx.move(to: CGPoint(x: 212, y: 220)); ctx.addLine(to: CGPoint(x: 330, y: 220)); ctx.strokePath()
    ctx.setLineDash(phase: 0, lengths: [])
    ctx.move(to: CGPoint(x: 330, y: 220)); ctx.addLine(to: CGPoint(x: 316, y: 228))
    ctx.move(to: CGPoint(x: 330, y: 220)); ctx.addLine(to: CGPoint(x: 316, y: 212)); ctx.strokePath()
    text("拖这里", 271, 229, size: 10, color: amber.withAlphaComponent(0.85), align: .center, in: ctx)

    // 四个分区胶囊（跟 App 首页的四个分区一一对应、同色）
    let chips: [(String, NSColor)] = [("游戏", rose), ("探究台", olive), ("棋 · 电路", teal), ("工具", violet)]
    let cw = 96.0, gap = 12.0, ch = 26.0, cy = 104.0
    let span = Double(chips.count) * cw + Double(chips.count - 1) * gap
    for (i, item) in chips.enumerated() {
        let r = CGRect(x: (W - span) / 2 + Double(i) * (cw + gap), y: cy, width: cw, height: ch)
        let p = CGPath(roundedRect: r, cornerWidth: 13, cornerHeight: 13, transform: nil)
        ctx.addPath(p); ctx.setFillColor(item.1.withAlphaComponent(0.16).cgColor); ctx.fillPath()
        ctx.addPath(p); ctx.setStrokeColor(item.1.withAlphaComponent(0.62).cgColor); ctx.setLineWidth(1); ctx.strokePath()
        text(item.0, r.midX, r.midY - 6.5, size: 12, color: item.1, align: .center, weight: .medium, in: ctx)
    }
    text("首页分四个分区，点卡片直接进项目", 270, 138, size: 11, color: dim, align: .center, in: ctx)

    // 提示三行，全在系统标签（到 CG 158）下面
    text("把左边图标拖到右边 Applications 就装好了", 270, 78, size: 14, color: paper.withAlphaComponent(0.90), align: .center, in: ctx)
    text("没有开发者签名：第一次打开请右键图标 →「打开」，之后双击即可。", 270, 56, size: 11.5, color: dim, align: .center, in: ctx)
    text("更新源 47.116.122.5:43814 · 不联网也能玩随包的那份", 270, 36, size: 10.5,
         color: dim.withAlphaComponent(0.72), align: .center, in: ctx)
}

for (name, scale) in [("background.png", 1), ("background@2x.png", 2)] {
    save(canvas(540 * scale, 380 * scale) { ctx in
        ctx.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
        drawDmgBg(ctx)
    }, name)
}
