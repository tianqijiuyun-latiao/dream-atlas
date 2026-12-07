use std::process::Command;

fn main() {
    println!("cargo:rerun-if-env-changed=DREAM_ATLAS_BUILD_SHA");
    println!("cargo:rerun-if-env-changed=DREAM_ATLAS_BUILD_CHANNEL");
    println!("cargo:rerun-if-env-changed=DREAM_ATLAS_BUILD_VERSION");
    println!("cargo:rerun-if-changed=../.git/HEAD");

    let build_sha = std::env::var("DREAM_ATLAS_BUILD_SHA")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            Command::new("git")
                .args(["rev-parse", "--short=7", "HEAD"])
                .output()
                .ok()
                .filter(|o| o.status.success())
                .and_then(|o| String::from_utf8(o.stdout).ok())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
        .unwrap_or_else(|| "local".to_string());

    let build_channel = std::env::var("DREAM_ATLAS_BUILD_CHANNEL")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "dev".to_string());

    let pkg_version = std::env::var("CARGO_PKG_VERSION").unwrap_or_else(|_| "1.0.0".to_string());
    let build_version = std::env::var("DREAM_ATLAS_BUILD_VERSION")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(pkg_version);

    println!("cargo:rustc-env=DREAM_ATLAS_BUILD_SHA={build_sha}");
    println!("cargo:rustc-env=DREAM_ATLAS_BUILD_CHANNEL={build_channel}");
    println!("cargo:rustc-env=DREAM_ATLAS_BUILD_VERSION={build_version}");

    tauri_build::build()
}
