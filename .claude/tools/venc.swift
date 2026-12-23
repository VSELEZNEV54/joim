// Мини-кодировщик на AVFoundation (ffmpeg на машине нет).
//   venc probe   IN
//   venc sheet   IN OUT.jpg N                     — N кадров в ряд, высота 300
//   venc poster  IN OUT.jpg T W H FX [Q]          — кадр в момент T, кадрирование cover с фокусом FX (0..1)
//   venc preview IN OUT.mp4 START DUR W H FX KBPS — без звука, cover-кадрирование
//   venc full    IN OUT.mp4 LONG KBPS [AKBPS]     — со звуком, длинная сторона LONG
//   venc bg      IN OUT.mp4 START DUR Y0 Y1 W KBPS [CX CY RX RY] — фон без звука: оставить строки Y0..Y1 (доли сверху),
//                ширина W; необязательно размыть овал CX CY RX RY (доли кадра), например вшитый логотип; SHARP=0.5 резкость
import AVFoundation
import CoreImage
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
func die(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }
guard args.count >= 3 else { die("usage") }
let mode = args[1]
let src = URL(fileURLWithPath: args[2])
let asset = AVURLAsset(url: src, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
guard let vtrack = asset.tracks(withMediaType: .video).first else { die("нет видео") }
let atrack = asset.tracks(withMediaType: .audio).first

func oriented() -> (CGSize, CGAffineTransform) {
  let r = CGRect(origin: .zero, size: vtrack.naturalSize).applying(vtrack.preferredTransform)
  let fix = CGAffineTransform(translationX: -r.minX, y: -r.minY)
  return (CGSize(width: abs(r.width), height: abs(r.height)), vtrack.preferredTransform.concatenating(fix))
}

func even(_ x: Double) -> Int { max(2, Int((x / 2).rounded()) * 2) }

func coverTransform(_ base: CGAffineTransform, _ o: CGSize, _ W: Double, _ H: Double, _ fx: Double) -> CGAffineTransform {
  let s = max(W / o.width, H / o.height)
  let sw = o.width * s, sh = o.height * s
  return base.concatenating(CGAffineTransform(scaleX: s, y: s))
    .concatenating(CGAffineTransform(translationX: -(sw - W) * fx, y: -(sh - H) * 0.5))
}

func composition(_ t: CGAffineTransform, _ W: Int, _ H: Int) -> AVMutableVideoComposition {
  let vc = AVMutableVideoComposition()
  vc.renderSize = CGSize(width: W, height: H)
  let fps = min(Double(vtrack.nominalFrameRate > 0 ? vtrack.nominalFrameRate : 30), 30)
  vc.frameDuration = CMTime(value: 1, timescale: CMTimeScale(fps.rounded()))
  let ins = AVMutableVideoCompositionInstruction()
  ins.timeRange = CMTimeRange(start: .zero, duration: asset.duration)
  let li = AVMutableVideoCompositionLayerInstruction(assetTrack: vtrack)
  li.setTransform(t, at: .zero)
  ins.layerInstructions = [li]
  vc.instructions = [ins]
  // цвет задан явно: у ролика с пометкой UseGamma кадры иначе уходят в зеленый
  vc.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
  vc.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
  vc.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
  return vc
}

func shifted(_ sb: CMSampleBuffer, _ off: CMTime) -> CMSampleBuffer? {
  if off == .zero { return sb }
  var n: CMItemCount = 0
  CMSampleBufferGetSampleTimingInfoArray(sb, entryCount: 0, arrayToFill: nil, entriesNeededOut: &n)
  var info = [CMSampleTimingInfo](repeating: CMSampleTimingInfo(), count: n)
  CMSampleBufferGetSampleTimingInfoArray(sb, entryCount: n, arrayToFill: &info, entriesNeededOut: &n)
  for i in 0..<n {
    info[i].presentationTimeStamp = CMTimeSubtract(info[i].presentationTimeStamp, off)
    if info[i].decodeTimeStamp.isValid { info[i].decodeTimeStamp = CMTimeSubtract(info[i].decodeTimeStamp, off) }
  }
  var out: CMSampleBuffer?
  CMSampleBufferCreateCopyWithNewTiming(allocator: nil, sampleBuffer: sb, sampleTimingEntryCount: n, sampleTimingArray: &info, sampleBufferOut: &out)
  return out
}

func encode(out: URL, W: Int, H: Int, t: CGAffineTransform, start: Double, dur: Double?, kbps: Int, akbps: Int?, vc: AVVideoComposition? = nil) {
  try? FileManager.default.removeItem(at: out)
  let reader = try! AVAssetReader(asset: asset)
  let st = CMTime(seconds: start, preferredTimescale: 600)
  if let d = dur { reader.timeRange = CMTimeRange(start: st, duration: CMTime(seconds: d, preferredTimescale: 600)) }
  else if start > 0 { reader.timeRange = CMTimeRange(start: st, end: asset.duration) }
  let vout = AVAssetReaderVideoCompositionOutput(videoTracks: [vtrack], videoSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange])
  vout.videoComposition = vc ?? composition(t, W, H)
  vout.alwaysCopiesSampleData = false
  reader.add(vout)
  var aout: AVAssetReaderAudioMixOutput?
  if akbps != nil, let a = atrack {
    let o = AVAssetReaderAudioMixOutput(audioTracks: [a], audioSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false])
    reader.add(o); aout = o
  }
  let writer = try! AVAssetWriter(outputURL: out, fileType: .mp4)
  writer.shouldOptimizeForNetworkUse = true
  let vin = AVAssetWriterInput(mediaType: .video, outputSettings: [
    AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: W, AVVideoHeightKey: H,
    AVVideoCompressionPropertiesKey: [
      AVVideoAverageBitRateKey: kbps * 1000,
      AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
      AVVideoH264EntropyModeKey: AVVideoH264EntropyModeCABAC,
      AVVideoMaxKeyFrameIntervalKey: 60,
      AVVideoAllowFrameReorderingKey: true,
    ]])
  vin.expectsMediaDataInRealTime = false
  writer.add(vin)
  var ain: AVAssetWriterInput?
  if let _ = aout, let ak = akbps {
    let i = AVAssetWriterInput(mediaType: .audio, outputSettings: [
      AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2, AVEncoderBitRateKey: ak * 1000])
    i.expectsMediaDataInRealTime = false
    writer.add(i); ain = i
  }
  guard reader.startReading() else { die("reader: \(String(describing: reader.error))") }
  writer.startWriting()
  writer.startSession(atSourceTime: .zero)
  let off = (start > 0) ? st : .zero
  let g = DispatchGroup()
  func pump(_ input: AVAssetWriterInput, _ output: AVAssetReaderOutput, _ label: String) {
    g.enter()
    let q = DispatchQueue(label: label)
    var done = false
    input.requestMediaDataWhenReady(on: q) {
      while input.isReadyForMoreMediaData && !done {
        if let sb = output.copyNextSampleBuffer() {
          if let s2 = shifted(sb, off) {
            let pts = CMSampleBufferGetPresentationTimeStamp(s2)
            if pts.seconds < -0.05 { continue }
            if !input.append(s2) { done = true; input.markAsFinished(); g.leave(); return }
          }
        } else { done = true; input.markAsFinished(); g.leave(); return }
      }
    }
  }
  pump(vin, vout, "v")
  if let ai = ain, let ao = aout { pump(ai, ao, "a") }
  g.wait()
  let sem = DispatchSemaphore(value: 0)
  writer.finishWriting { sem.signal() }
  sem.wait()
  if writer.status != .completed { die("writer: \(String(describing: writer.error))") }
  let size = (try? FileManager.default.attributesOfItem(atPath: out.path)[.size] as? Int) ?? 0
  print(String(format: "%@  %dx%d  %.2f МБ", out.lastPathComponent, W, H, Double(size) / 1_048_576))
}

func frame(at t: Double, maxSize: CGSize = .zero) -> CGImage {
  let g = AVAssetImageGenerator(asset: asset)
  g.appliesPreferredTrackTransform = true
  g.requestedTimeToleranceBefore = CMTime(seconds: 0.1, preferredTimescale: 600)
  g.requestedTimeToleranceAfter = CMTime(seconds: 0.1, preferredTimescale: 600)
  if maxSize != .zero { g.maximumSize = maxSize }
  return try! g.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil)
}

func writeJPEG(_ img: CGImage, _ out: URL, _ q: Double) {
  let d = CGImageDestinationCreateWithURL(out as CFURL, UTType.jpeg.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(d, img, [kCGImageDestinationLossyCompressionQuality: q, kCGImagePropertyOrientation: 1] as CFDictionary)
  CGImageDestinationFinalize(d)
}

func ctx(_ W: Int, _ H: Int) -> CGContext {
  CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
}

let (osize, base) = oriented()
let dur = asset.duration.seconds

switch mode {
case "probe":
  let fps = vtrack.nominalFrameRate
  print(String(format: "%.1f с  %dx%d  %.0f к/с  звук:%@  %.1f Мбит/с", dur, Int(osize.width), Int(osize.height), fps, atrack == nil ? "нет" : "да", vtrack.estimatedDataRate / 1_000_000))
case "sheet":
  let n = Int(args[4])!
  let h = 300.0, w = (h * osize.width / osize.height).rounded()
  let c = ctx(Int(w) * n + 6 * (n - 1), Int(h))
  c.setFillColor(CGColor(gray: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: c.width, height: c.height))
  for i in 0..<n {
    let t = dur * (Double(i) + 0.5) / Double(n)
    let img = frame(at: t, maxSize: CGSize(width: w * 2, height: h * 2))
    c.draw(img, in: CGRect(x: Double(i) * (w + 6), y: 0, width: w, height: h))
  }
  writeJPEG(c.makeImage()!, URL(fileURLWithPath: args[3]), 0.8)
  print("ok", n)
case "poster":
  let t = Double(args[4])!, W = Int(args[5])!, H = Int(args[6])!, fx = Double(args[7])!
  let q = args.count > 8 ? Double(args[8])! : 0.8
  let img = frame(at: t)
  let iw = Double(img.width), ih = Double(img.height)
  let s = max(Double(W) / iw, Double(H) / ih)
  let c = ctx(W, H)
  c.interpolationQuality = .high
  c.draw(img, in: CGRect(x: -(iw * s - Double(W)) * fx, y: -(ih * s - Double(H)) * 0.5, width: iw * s, height: ih * s))
  writeJPEG(c.makeImage()!, URL(fileURLWithPath: args[3]), q)
  let size = (try? FileManager.default.attributesOfItem(atPath: args[3])[.size] as? Int) ?? 0
  print(String(format: "poster %dx%d %.0f КБ", W, H, Double(size) / 1024))
case "preview":
  let start = Double(args[4])!, d = Double(args[5])!, W = Int(args[6])!, H = Int(args[7])!, fx = Double(args[8])!, kb = Int(args[9])!
  encode(out: URL(fileURLWithPath: args[3]), W: W, H: H, t: coverTransform(base, osize, Double(W), Double(H), fx), start: start, dur: min(d, dur - start), kbps: kb, akbps: nil)
case "full":
  let long = Double(args[4])!, kb = Int(args[5])!
  let ak = args.count > 6 ? Int(args[6])! : 128
  let s = min(1, long / max(osize.width, osize.height))
  let W = even(osize.width * s), H = even(osize.height * s)
  let t = base.concatenating(CGAffineTransform(scaleX: Double(W) / osize.width, y: Double(H) / osize.height))
  encode(out: URL(fileURLWithPath: args[3]), W: W, H: H, t: t, start: 0, dur: nil, kbps: kb, akbps: ak)
case "bg":
  let start = Double(args[4])!, d = Double(args[5])!, y0 = Double(args[6])!, y1 = Double(args[7])!
  let W = even(Double(args[8])!), kb = Int(args[9])!
  let H = even(Double(W) * osize.height * (y1 - y0) / osize.width)
  let spot: [Double]? = args.count > 13 ? [Double(args[10])!, Double(args[11])!, Double(args[12])!, Double(args[13])!] : nil
  let vc = AVMutableVideoComposition(asset: asset) { req in
    let srcImg = req.sourceImage
    let ext = srcImg.extent
    var img = srcImg
    if let sp = spot {
      // размытый и притемненный овал, края плавные: вшитый логотип не читается
      let blurred = srcImg.clampedToExtent().applyingGaussianBlur(sigma: Double(ext.width) * 0.014)
        .applyingFilter("CIExposureAdjust", parameters: ["inputEV": -1.0]).cropped(to: ext)
      let c = CIVector(x: ext.width * sp[0], y: ext.height * (1 - sp[1]))
      let r = ext.width * max(sp[2], sp[3] * ext.height / ext.width)
      let mask = CIFilter(name: "CIRadialGradient", parameters: ["inputCenter": c, "inputRadius0": r * 0.75, "inputRadius1": r * 1.15,
        "inputColor0": CIColor(red: 1, green: 1, blue: 1), "inputColor1": CIColor(red: 0, green: 0, blue: 0)])!.outputImage!.cropped(to: ext)
      img = blurred.applyingFilter("CIBlendWithMask", parameters: [kCIInputBackgroundImageKey: srcImg, kCIInputMaskImageKey: mask])
    }
    // легкая резкость: исходники 720p на большом экране растягиваются и мылятся (SHARP=0 выключает)
    let sharp = Double(ProcessInfo.processInfo.environment["SHARP"] ?? "0.5") ?? 0.5
    if sharp > 0 { img = img.applyingFilter("CISharpenLuminance", parameters: ["inputSharpness": sharp, "inputRadius": 1.6]).cropped(to: ext) }
    // CoreImage считает y снизу: строки Y0..Y1 сверху
    let crop = CGRect(x: 0, y: ext.height * (1 - y1), width: ext.width, height: ext.height * (y1 - y0))
    let k = Double(W) / ext.width
    img = img.cropped(to: crop).transformed(by: CGAffineTransform(translationX: 0, y: -crop.minY)).transformed(by: CGAffineTransform(scaleX: k, y: k))
    req.finish(with: img, context: nil)
  }
  vc.renderSize = CGSize(width: W, height: H)
  vc.frameDuration = CMTime(value: 1, timescale: 25)
  encode(out: URL(fileURLWithPath: args[3]), W: W, H: H, t: base, start: start, dur: min(d, dur - start), kbps: kb, akbps: nil, vc: vc)
default: die("mode?")
}
