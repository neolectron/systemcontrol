# Logos of self-hosted and popular apps (Jellyfin, Sonarr, qBittorrent…), from
# dashboard-icons (Apache-2.0): the SVGs and their metadata (names and aliases) only.
{ fetchFromGitHub }:
fetchFromGitHub {
  owner = "homarr-labs";
  repo = "dashboard-icons";
  rev = "a3b1928ca23eb004d33577c7473474aeb0d58bef";
  sparseCheckout = [ "svg" ];
  hash = "sha256-tfsitrj6Y/OLs7+mpKIDakEoT8ceRmTQEctue2yH7f0=";
}
