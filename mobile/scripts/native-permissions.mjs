// `npx cap add android|ios` sonrasında mikrofon izinlerini yerel projelere ekler.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const manifest = 'android/app/src/main/AndroidManifest.xml';
if (existsSync(manifest)) {
  let xml = readFileSync(manifest, 'utf8');
  for (const p of ['android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS']) {
    if (!xml.includes(p)) xml = xml.replace('</manifest>', `    <uses-permission android:name="${p}" />\n</manifest>`);
  }
  writeFileSync(manifest, xml);
  console.log('Android: mikrofon izinleri eklendi');
}

const plist = 'ios/App/App/Info.plist';
if (existsSync(plist)) {
  let s = readFileSync(plist, 'utf8');
  if (!s.includes('NSMicrophoneUsageDescription')) {
    s = s.replace(/<dict>/, '<dict>\n\t<key>NSMicrophoneUsageDescription</key>\n\t<string>Ses kaydı alıp konuşma ve sessizlik bölümlerini ayırt etmek için mikrofon kullanılır.</string>');
    writeFileSync(plist, s);
    console.log('iOS: mikrofon açıklaması eklendi');
  }
}
