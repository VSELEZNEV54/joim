// cutout: вырезает товар с темного фона рендера и сохраняет PNG с прозрачностью (Vision, выделение объекта macOS 14+).
// Бесплатно и локально, без сервисов. Нужен для светлых плиток каталога (modelTile.light в products.json).
//   swiftc -O .claude/tools/cutout.swift -o /tmp/cutout
//   /tmp/cutout <вход.jpg> <выход.png> [--all]
// По умолчанию берется самый крупный объект кадра; --all оставляет все найденные объекты (товар с кейсом и насадками).
import Foundation
import Vision
import CoreImage
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count >= 3 else { FileHandle.standardError.write("cutout <in> <out.png> [--all]\n".data(using: .utf8)!); exit(2) }
let input = URL(fileURLWithPath: args[1]), output = URL(fileURLWithPath: args[2])
let keepAll = args.contains("--all")

guard let src = CGImageSourceCreateWithURL(input as CFURL, nil), let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
  FileHandle.standardError.write("не открылся \(input.path)\n".data(using: .utf8)!); exit(1)
}
let handler = VNImageRequestHandler(cgImage: cg, options: [:])
let req = VNGenerateForegroundInstanceMaskRequest()
do { try handler.perform([req]) } catch { FileHandle.standardError.write("Vision: \(error)\n".data(using: .utf8)!); exit(1) }
guard let obs = req.results?.first else { FileHandle.standardError.write("объект не найден\n".data(using: .utf8)!); exit(1) }

var instances = obs.allInstances
if !keepAll, instances.count > 1 {
  // самый крупный объект по площади маски
  var best = instances.first!, bestArea = -1
  for i in instances {
    if let m = try? obs.generateScaledMaskForImage(forInstances: IndexSet(integer: i), from: handler) {
      CVPixelBufferLockBaseAddress(m, .readOnly)
      let w = CVPixelBufferGetWidth(m), h = CVPixelBufferGetHeight(m), row = CVPixelBufferGetBytesPerRow(m)
      let base = CVPixelBufferGetBaseAddress(m)!.assumingMemoryBound(to: Float32.self)
      var area = 0
      for y in stride(from: 0, to: h, by: 4) { for x in stride(from: 0, to: w, by: 4) { if base[y * (row / 4) + x] > 0.5 { area += 1 } } }
      CVPixelBufferUnlockBaseAddress(m, .readOnly)
      if area > bestArea { bestArea = area; best = i }
    }
  }
  instances = IndexSet(integer: best)
}
do {
  let buf = try obs.generateMaskedImage(ofInstances: instances, from: handler, croppedToInstancesExtent: true)
  let ci = CIImage(cvPixelBuffer: buf)
  let ctx = CIContext()
  guard let out = ctx.createCGImage(ci, from: ci.extent, format: .RGBA8, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)) else { exit(1) }
  guard let dest = CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil) else { exit(1) }
  CGImageDestinationAddImage(dest, out, nil)
  CGImageDestinationFinalize(dest)
  print("\(output.path) \(out.width)x\(out.height) объектов: \(instances.count) из \(obs.allInstances.count)")
} catch { FileHandle.standardError.write("маска: \(error)\n".data(using: .utf8)!); exit(1) }
