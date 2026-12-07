param(
  [Parameter(Mandatory = $true)]
  [string]$Version
)

$ErrorActionPreference = "Stop"

if ($Version -notmatch '^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$') {
  Write-Error "版本号格式必须为 X.Y.Z（例如 1.0.1），当前输入：$Version"
}

$Tag = "v$Version"
$BaseSemver = ($Version -split '-')[0]

$Status = git status --porcelain
if ($Status) {
  Write-Error "工作区存在未提交改动，请先提交或暂存后再发版。"
}

Write-Host "🔄 同步版本号 $BaseSemver -> package.json / tauri.conf.json / Cargo.toml ..." -ForegroundColor Cyan

node -e "
  const fs = require('fs');
  const v = '$BaseSemver';
  for (const f of ['package.json', 'src-tauri/tauri.conf.json']) {
    const obj = JSON.parse(fs.readFileSync(f, 'utf8'));
    obj.version = v;
    fs.writeFileSync(f, JSON.stringify(obj, null, 2) + '\n');
  }
  const cargoPath = 'src-tauri/Cargo.toml';
  const cargo = fs.readFileSync(cargoPath, 'utf8').replace(/^version\s*=\s*\".*\"/m, 'version = \"' + v + '\"');
  fs.writeFileSync(cargoPath, cargo);
"

Write-Host "🧪 运行前端类型检查与单测..." -ForegroundColor Cyan
npx tsc -b
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "🦀 运行 Rust 后端单测..." -ForegroundColor Cyan
cargo test --manifest-path src-tauri/Cargo.toml
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

git add package.json src-tauri/tauri.conf.json src-tauri/Cargo.toml src-tauri/Cargo.lock
git commit -m "🔖 chore(release): bump version to $Tag"

Write-Host "🔀 推送 dev 并合并发布至 release（CI 将自动打 $Tag 标签、打包并镜像同步 main）..." -ForegroundColor Green
git push origin dev

git checkout release
git merge --ff-only dev
if ($LASTEXITCODE -ne 0) {
  git merge --no-edit dev
}
git push origin release

git checkout main
git merge --ff-only release
if ($LASTEXITCODE -ne 0) {
  git merge --no-edit release
}
git push origin main

git checkout dev
Write-Host "✅ 已完成发版推进！可在 GitHub Actions 查看 $Tag 自动构建与发布进度。" -ForegroundColor Green
