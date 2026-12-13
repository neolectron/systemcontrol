{
  lib,
  stdenv,
  nodejs_24,
  pnpm_12,
  pnpmConfigHook,
  fetchPnpmDeps,
  autoPatchelfHook,
  makeWrapper,
  udev,
  libusb1,
  noto-fonts-cjk-sans,
  noto-fonts-color-emoji,
  chromium,
  callPackage,
}:
stdenv.mkDerivation (finalAttrs: {
  pname = "systemcontrol";
  version = "0.2.0";
  src = lib.fileset.toSource {
    root = ../..;
    fileset = lib.fileset.unions [
      ../../package.json
      ../../pnpm-lock.yaml
      ../../pnpm-workspace.yaml
      ../../tsconfig.base.json
      ./package.json
      ./tsconfig.json
      ./src
      ./web
      ./assets
      # Prototype only: effect-ui-canvas, until it is published.
      ./vendor
      ./vitest.config.ts
      ../core/package.json
      ../core/tsconfig.json
      ../core/src
      ../linux/package.json
      ../linux/tsconfig.json
      ../linux/src
    ];
  };
  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname src;
    pnpm = pnpm_12;
    fetcherVersion = 4;
    hash = "sha256-ZhDB3jiY0vvNlmHK3Py03FWVTFJr+zYu4TI8hMYUraU=";
  };
  nativeBuildInputs = [
    nodejs_24
    pnpm_12
    pnpmConfigHook
    autoPatchelfHook
    makeWrapper
  ];
  buildInputs = [
    udev
    libusb1
    stdenv.cc.cc.lib
  ];
  # The lockfile pins pnpm 12.11.2; do not download a tool during an offline build.
  pnpm_config_pm_on_fail = "ignore";
  buildPhase = ''
    runHook preBuild
    # N-API addons are patched to this package set during fixup.
    # Keep only this platform: the npm archive also includes musl/foreign binaries.
    while IFS= read -r -d "" directory; do
      find "$directory" -mindepth 1 -maxdepth 1 -type d \
        ! -name "*-linux-${stdenv.hostPlatform.node.arch}" -exec rm -r {} +
    done < <(find node_modules/.pnpm -type d -name prebuilds -print0)
    pnpm --filter @systemcontrol/streamdeck build
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    directory="$out/lib/systemcontrol"
    mkdir -p "$directory" "$out/bin"
    cp -r node_modules packages package.json "$directory/"
    # Node 24 runs the TypeScript sources directly (type stripping); there is no build step.
    makeWrapper ${lib.getExe nodejs_24} "$out/bin/systemcontrol" \
      --set STREAMDECK_CJK_FONT "${noto-fonts-cjk-sans}/share/fonts/opentype/noto-cjk/NotoSansCJK-VF.otf.ttc" \
      --set STREAMDECK_EMOJI_FONT "${noto-fonts-color-emoji}/share/fonts/noto/NotoColorEmoji.ttf" \
      --set STREAMDECK_APP_ICONS "${callPackage ./app-icons.nix { }}" \
      --add-flags "$directory/packages/streamdeck/src/main.ts" \
      --prefix LD_LIBRARY_PATH : ${
        lib.makeLibraryPath [
          udev
          libusb1
          stdenv.cc.cc.lib
        ]
      }
    runHook postInstall
  '';
  doCheck = true;
  checkPhase = ''
    runHook preCheck
    # The deck tests are hermetic: an in-memory device, store and plugins.
    # The renderer tests check that emoji draw, with the font the wrapper sets.
    export STREAMDECK_EMOJI_FONT="${noto-fonts-color-emoji}/share/fonts/noto/NotoColorEmoji.ttf"
    # The parity test draws the deck in Chromium too.
    export CHROMIUM="${lib.getExe chromium}"
    pnpm --filter @systemcontrol/streamdeck exec vitest run
    runHook postCheck
  '';
  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    (cd "$TMPDIR"; HOME="$TMPDIR" "$out/bin/systemcontrol" studio --help > /dev/null)
    runHook postInstallCheck
  '';
  meta = {
    description = "Control a Linux desktop from a Stream Deck, a web Studio, a CLI and MCP";
    mainProgram = "systemcontrol";
    platforms = lib.platforms.linux;
  };
})
