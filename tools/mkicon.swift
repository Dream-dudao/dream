import Cocoa

// 把用户给的图标图变成 build/icon.png（1024×1024，外角透明）。
// 不用圆角矩形遮罩：源图那圈边是苹果的连续圆角（squircle），普通圆弧遮不齐，
// 角上会留一圈白边。改成从四个角洪水填充，只把"跟角连通的那片白"削成透明，
// 图中心的白色 16 不跟角连通，所以不会被误伤。
// 用法: swift mkicon.swift <源图> <输出目录>

let src = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "build/source-icon.jpg"
let outDir = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "build"
let S = 1024

guard let img = NSImage(contentsOfFile: src) else { print("读不到源图：\(src)"); exit(1) }
var propRect = CGRect(x: 0, y: 0, width: img.size.width, height: img.size.height)
guard let cg0 = img.cgImage(forProposedRect: &propRect, context: nil, hints: nil) else {
    print("源图解不出 CGImage"); exit(1)
}
let W = cg0.width, H = cg0.height
print("源图 \(W)×\(H)")

// 中心裁方（取短边）。裁出来是正方形，上下左右对称，所以 CG 的原点方向不影响结果
let side = min(W, H)
let cgCrop = cg0.cropping(to: CGRect(x: (W - side) / 2, y: (H - side) / 2, width: side, height: side))!

let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: S, pixelsHigh: S, bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
    bytesPerRow: S * 4, bitsPerPixel: 32)!
let ctx = NSGraphicsContext(bitmapImageRep: rep)!.cgContext
ctx.interpolationQuality = .high
ctx.draw(cgCrop, in: CGRect(x: 0, y: 0, width: S, height: S))

guard let base = rep.bitmapData else { print("拿不到像素"); exit(1) }
let px = UnsafeMutableBufferPointer(start: base, count: S * S * 4)
func idx(_ x: Int, _ y: Int) -> Int { (y * S + x) * 4 }
// CG 画进 bitmap 后行序是自下而上，但洪水填充对四个角一起做，方向无所谓
func isWhite(_ x: Int, _ y: Int) -> Bool {
    let i = idx(x, y)
    return Double(px[i]) > 236 && Double(px[i + 1]) > 236 && Double(px[i + 2]) > 236
}

// 四角洪水填充（8 邻域），标出"跟角连通的白"
var outside = [Bool](repeating: false, count: S * S)
var stack = [(0, 0), (S - 1, 0), (0, S - 1), (S - 1, S - 1)]
for (sx, sy) in stack where isWhite(sx, sy) && !outside[sy * S + sx] {
    outside[sy * S + sx] = true
    var q = [(sx, sy)]
    while let (x, y) = q.popLast() {
        for dx in (-1...1) { for dy in (-1...1) where dx != 0 || dy != 0 {
            let nx = x + dx, ny = y + dy
            if nx < 0 || ny < 0 || nx >= S || ny >= S { continue }
            let k = ny * S + nx
            if outside[k] || !isWhite(nx, ny) { continue }
            outside[k] = true; q.append((nx, ny))
        } }
    }
}
let cut = outside.reduce(0) { $0 + ($1 ? 1 : 0) }
print("削掉的外角像素 \(cut) 个（占 \(String(format: "%.2f", Double(cut) / Double(S * S) * 100))%）")

// 边缘外扩 1 px 吃掉 JPEG 的白晕，再对 alpha 做一次 3×3 均值，边不至于锯齿
var dil = outside
for y in 1..<(S - 1) { for x in 1..<(S - 1) {
    if outside[y * S + x] { continue }
    if outside[(y - 1) * S + x] || outside[(y + 1) * S + x] || outside[y * S + x - 1] || outside[y * S + x + 1] {
        dil[y * S + x] = true
    }
} }
var alpha = [UInt8](repeating: 255, count: S * S)
for i in 0..<(S * S) { alpha[i] = dil[i] ? 0 : 255 }
var soft = alpha
for y in 1..<(S - 1) { for x in 1..<(S - 1) {
    var sum = 0
    for dy in (-1...1) { for dx in (-1...1) { sum += Int(alpha[(y + dy) * S + x + dx]) } }
    soft[y * S + x] = UInt8(sum / 9)
} }
for y in 0..<S { for x in 0..<S { px[idx(x, y) + 3] = soft[y * S + x] } }

// premultiplied 关掉后再写 alpha 才有意义，这里建 rep 时用的是非前置格式，直接保存即可
let url = URL(fileURLWithPath: outDir + "/icon.png")
try! rep.representation(using: .png, properties: [:])!.write(to: url)
print("写了 \(url.path) \(rep.pixelsWide)×\(rep.pixelsHigh)")
print("自检 α：外角 \(px[idx(1, 1) + 3])，边中点 \(px[idx(S / 2, 1) + 3])，中心 \(px[idx(S / 2, S / 2) + 3])")
