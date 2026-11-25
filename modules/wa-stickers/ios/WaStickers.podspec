Pod::Spec.new do |s|
  s.name           = 'WaStickers'
  s.version        = '1.0.0'
  s.summary        = 'Send runtime-created sticker packs to WhatsApp'
  s.description    = 'Send runtime-created sticker packs to WhatsApp'
  s.license        = 'MIT'
  s.author         = 'Stickify'
  s.homepage       = 'https://example.invalid'
  s.platforms      = { :ios => '13.4' }
  s.swift_version  = '5.4'
  s.source         = { git: 'https://example.invalid/wa-stickers.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
