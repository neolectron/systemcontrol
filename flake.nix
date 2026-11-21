{
  description = "Stream Deck Studio and shared Linux system controls";

  inputs.nixpkgs.url = "github:nixos/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      system = "x86_64-linux";
      pkgs = nixpkgs.legacyPackages.${system};
      package = pkgs.callPackage ./packages/streamdeck/default.nix { };
    in
    {
      packages.${system} = {
        default = package;
        streamdeck-studio = package;
      };
      checks.${system}.streamdeck-studio = package;

      # Builds with the importing configuration's packages, so a host that sets
      # `inputs.nixpkgs.follows` gets the same glibc and native libraries.
      homeManagerModules.default = ./nix/home-manager.nix;

      devShells.${system}.default = pkgs.mkShell {
        STREAMDECK_CJK_FONT = "${pkgs.noto-fonts-cjk-sans}/share/fonts/opentype/noto-cjk/NotoSansCJK-VF.otf.ttc";
        packages = [
          pkgs.nodejs_24
          pkgs.pnpm_12
          pkgs.usbutils
          pkgs.pulseaudio # pactl controls PipeWire's existing PulseAudio interface.
          pkgs.glib # gio launches selected installed desktop applications.
          pkgs.systemd # busctl JSON transports local MPRIS controls; no daemon activation.
          pkgs.pkg-config
          pkgs.python3
        ];
        buildInputs = [
          pkgs.libusb1
          pkgs.udev
        ];
        # node-hid's prebuilt hidraw addon dlopens libudev on NixOS.
        LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath [
          pkgs.udev
          pkgs.libusb1
          pkgs.stdenv.cc.cc.lib
        ];
      };
    };
}
