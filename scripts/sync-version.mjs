// Đồng bộ số phiên bản của Maestro từ một nguồn duy nhất.
// Nguồn: .claude-plugin/plugin.json. Đích: plugin.json (Antigravity),
// ui/package.json, ui/package-lock.json. (ui/server.mjs đọc ui/package.json
// khi chạy; ui/src/app.ts nhận phiên bản lúc build, xem ui/build.mjs.)
//
//   node scripts/sync-version.mjs          ghi các file lệch
//   node scripts/sync-version.mjs --check  chỉ kiểm tra, lệch thì thoát mã 1
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const check = process.argv.includes('--check')

const source = JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8'))
const version = source.version
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/.test(version)) {
  console.error(`.claude-plugin/plugin.json: "version" không hợp lệ: ${JSON.stringify(version)}`)
  process.exit(1)
}

// Mỗi đích: file và số lần xuất hiện đầu tiên của `"version": "..."` cần thay
// (package-lock có hai: gói gốc ở cấp ngoài và ở packages[""]).
const targets = [
  { file: 'plugin.json', count: 1 },
  { file: 'ui/package.json', count: 1 },
  { file: 'ui/package-lock.json', count: 2 },
]

let stale = 0
for (const { file, count } of targets) {
  const full = path.join(root, file)
  const text = fs.readFileSync(full, 'utf8')
  let seen = 0
  const next = text.replace(/("version":\s*")[^"]*(")/g, (match, a, b) =>
    ++seen <= count ? `${a}${version}${b}` : match,
  )
  if (seen < count) {
    console.error(`${file}: không tìm thấy đủ ${count} trường "version"`)
    process.exit(1)
  }
  if (next === text) {
    console.log(`ok     ${file}`)
    continue
  }
  stale++
  if (check) {
    console.log(`lệch   ${file} (cần ${version})`)
  } else {
    fs.writeFileSync(full, next, 'utf8')
    console.log(`đã sửa ${file} -> ${version}`)
  }
}

if (check && stale > 0) process.exit(1)
