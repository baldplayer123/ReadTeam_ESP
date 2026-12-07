# Environnement du serveur : nix-shell (dans server/)
{ pkgs ? import <nixpkgs> {} }:
pkgs.mkShell {
  packages = [
    pkgs.mosquitto
    pkgs.openssl
    (pkgs.python3.withPackages (p: [ p.fastapi p.uvicorn p.paho-mqtt ]))
  ];
}
