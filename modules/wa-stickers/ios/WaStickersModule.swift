import ExpoModulesCore
import UIKit
import Vision
import CoreImage
import Photos

// Implements WhatsApp's iOS sticker interoperability: the pack (images base64-encoded) is placed on the
// pasteboard under "net.whatsapp.third-party.sticker-pack", then whatsapp://stickerPack is opened.
// Requires LSApplicationQueriesSchemes to contain "whatsapp" (set in app.json).
public class WaStickersModule: Module {
  private let pasteboardType = "net.whatsapp.third-party.sticker-pack"

  public func definition() -> ModuleDefinition {
    Name("WaStickers")

    AsyncFunction("isWhatsAppInstalled") { (promise: Promise) in
      DispatchQueue.main.async {
        promise.resolve(UIApplication.shared.canOpenURL(URL(string: "whatsapp://")!))
      }
    }

    // Cuts the main subject out of a photo (Vision foreground mask, iOS 17+). Returns a file:// URI of a transparent PNG.
    AsyncFunction("removeBackground") { (uri: String, promise: Promise) in
      guard #available(iOS 17.0, *) else {
        promise.reject("E_UNSUPPORTED", "Background removal needs iOS 17 or newer")
        return
      }
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          guard let url = URL(string: uri), let input = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else {
            throw NSError(domain: "WaStickers", code: 2, userInfo: [NSLocalizedDescriptionKey: "Could not read the image"])
          }
          let request = VNGenerateForegroundInstanceMaskRequest()
          let handler = VNImageRequestHandler(ciImage: input)
          try handler.perform([request])
          guard let obs = request.results?.first, !obs.allInstances.isEmpty else {
            throw NSError(domain: "WaStickers", code: 3, userInfo: [NSLocalizedDescriptionKey: "No clear subject was found in this photo."])
          }
          let buffer = try obs.generateMaskedImage(ofInstances: obs.allInstances, from: handler, croppedToInstancesExtent: false)
          let out = CIImage(cvPixelBuffer: buffer)
          let ctx = CIContext()
          guard let data = ctx.pngRepresentation(of: out, format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()) else {
            throw NSError(domain: "WaStickers", code: 4, userInfo: [NSLocalizedDescriptionKey: "Could not encode the cutout"])
          }
          let file = FileManager.default.temporaryDirectory.appendingPathComponent("cutout_\(Int(Date().timeIntervalSince1970 * 1000)).png")
          try data.write(to: file)
          promise.resolve(file.absoluteString)
        } catch {
          promise.reject("E_SEGMENTATION", error.localizedDescription)
        }
      }
    }

    // Every separate subject as its own cropped transparent PNG: [{ uri, width, height, x, y }] (iOS 17+).
    AsyncFunction("findSubjects") { (uri: String, promise: Promise) in
      guard #available(iOS 17.0, *) else {
        promise.reject("E_UNSUPPORTED", "Subject detection needs iOS 17 or newer")
        return
      }
      DispatchQueue.global(qos: .userInitiated).async {
        do {
          guard let url = URL(string: uri), let input = CIImage(contentsOf: url, options: [.applyOrientationProperty: true]) else {
            throw NSError(domain: "WaStickers", code: 2, userInfo: [NSLocalizedDescriptionKey: "Could not read the image"])
          }
          let request = VNGenerateForegroundInstanceMaskRequest()
          let handler = VNImageRequestHandler(ciImage: input)
          try handler.perform([request])
          guard let obs = request.results?.first else { promise.resolve([[String: Any]]()); return }
          let ctx = CIContext()
          let stamp = Int(Date().timeIntervalSince1970 * 1000)
          var found: [[String: Any]] = []
          for (n, idx) in obs.allInstances.enumerated() {
            if n >= 6 { break }
            let buffer = try obs.generateMaskedImage(ofInstances: IndexSet(integer: idx), from: handler, croppedToInstancesExtent: true)
            let img = CIImage(cvPixelBuffer: buffer)
            guard let data = ctx.pngRepresentation(of: img, format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB()) else { continue }
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("subject_\(stamp)_\(n).png")
            try data.write(to: file)
            found.append(["uri": file.absoluteString, "width": Int(img.extent.width), "height": Int(img.extent.height), "x": 0, "y": 0])
          }
          promise.resolve(found)
        } catch {
          promise.reject("E_SEGMENTATION", error.localizedDescription)
        }
      }
    }

    // Saves a PNG to the Photos library (add-only permission).
    AsyncFunction("saveImageToGallery") { (uri: String, displayName: String, promise: Promise) in
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        guard status == .authorized || status == .limited, let url = URL(string: uri) else {
          promise.reject("E_DENIED", "Allow Photos access to save the sticker.")
          return
        }
        PHPhotoLibrary.shared().performChanges({
          _ = PHAssetChangeRequest.creationRequestForAssetFromImage(atFileURL: url)
        }) { ok, err in
          if ok { promise.resolve(uri) } else { promise.reject("E_SAVE", err?.localizedDescription ?? "Could not save the image") }
        }
      }
    }

    // Android-only feature (share-sheet target); iOS has no equivalent here.
    AsyncFunction("getSharedImage") { () -> String? in nil }

    AsyncFunction("addStickerPack") { (identifier: String, name: String, rootDir: String, promise: Promise) in
      do {
        let payload = try self.buildPayload(identifier: identifier, rootDir: rootDir)
        DispatchQueue.main.async {
          UIPasteboard.general.setItems(
            [[self.pasteboardType: payload]],
            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(60)]
          )
          guard let url = URL(string: "whatsapp://stickerPack"), UIApplication.shared.canOpenURL(url) else {
            promise.reject("E_WHATSAPP", "WhatsApp is not installed or cannot be opened")
            return
          }
          UIApplication.shared.open(url, options: [:]) { ok in
            if ok { promise.resolve("launched") } else { promise.reject("E_WHATSAPP", "Could not open WhatsApp") }
          }
        }
      } catch {
        promise.reject("E_PACK", error.localizedDescription)
      }
    }
  }

  private func buildPayload(identifier: String, rootDir: String) throws -> Data {
    let root = URL(fileURLWithPath: rootDir, isDirectory: true)
    let indexData = try Data(contentsOf: root.appendingPathComponent("contents.json"))
    guard
      let index = try JSONSerialization.jsonObject(with: indexData) as? [String: Any],
      let packs = index["sticker_packs"] as? [[String: Any]],
      let pack = packs.first(where: { ($0["identifier"] as? String) == identifier })
    else { throw NSError(domain: "WaStickers", code: 1, userInfo: [NSLocalizedDescriptionKey: "Pack not found"]) }

    let dir = root.appendingPathComponent(identifier, isDirectory: true)
    let trayFile = pack["tray_image_file"] as? String ?? "tray.png"
    let tray = try Data(contentsOf: dir.appendingPathComponent(trayFile))

    var stickers: [[String: Any]] = []
    for s in (pack["stickers"] as? [[String: Any]] ?? []) {
      guard let file = s["image_file"] as? String else { continue }
      let data = try Data(contentsOf: dir.appendingPathComponent(file))
      stickers.append([
        "image_data": data.base64EncodedString(),
        "emojis": s["emojis"] as? [String] ?? [],
        "accessibility_text": s["accessibility_text"] as? String ?? ""
      ])
    }

    var json: [String: Any] = [
      "identifier": identifier,
      "name": pack["name"] as? String ?? "",
      "publisher": pack["publisher"] as? String ?? "",
      "tray_image": tray.base64EncodedString(),
      "ios_app_store_link": index["ios_app_store_link"] as? String ?? "",
      "android_play_store_link": index["android_play_store_link"] as? String ?? "",
      "publisher_email": pack["publisher_email"] as? String ?? "",
      "publisher_website": pack["publisher_website"] as? String ?? "",
      "privacy_policy_website": pack["privacy_policy_website"] as? String ?? "",
      "license_agreement_website": pack["license_agreement_website"] as? String ?? "",
      "is_animated_sticker_pack": pack["animated_sticker_pack"] as? Bool ?? false,
      "avoid_cache": pack["avoid_cache"] as? Bool ?? false,
      "stickers": stickers
    ]
    json["image_data_version"] = pack["image_data_version"] as? String ?? "1"
    return try JSONSerialization.data(withJSONObject: json, options: [])
  }
}
