// swift-tools-version:5.9

import PackageDescription

let package = Package(
    name: "CryptoNewsExample",
    platforms: [.macOS(.v12)],
    targets: [
        .executableTarget(
            name: "CryptoNews",
            path: ".",
            exclude: ["README.md"],
            sources: ["CryptoNews.swift"]
        ),
    ]
)
