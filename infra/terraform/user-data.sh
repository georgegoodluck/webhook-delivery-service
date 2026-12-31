#!/bin/bash
# First boot only: installs Docker. The application arrives with each deployment.
set -euo pipefail

dnf install -y docker
systemctl enable --now docker

version=v5.8.1
plugins=/usr/local/lib/docker/cli-plugins
base=https://github.com/docker/compose/releases/download/$version
mkdir -p "$plugins"
cd "$plugins"
curl -fsSLO "$base/docker-compose-linux-aarch64"
curl -fsSL "$base/docker-compose-linux-aarch64.sha256" | sha256sum --check
mv docker-compose-linux-aarch64 docker-compose
chmod +x docker-compose

# Room for a brief peak, such as old and new containers running side by side.
dd if=/dev/zero of=/swapfile bs=1M count=1024
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo "/swapfile none swap sw 0 0" >> /etc/fstab
