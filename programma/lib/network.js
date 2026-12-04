import { networkInterfaces } from 'node:os';

// Schede da ignorare: VPN e reti virtuali (Windows, macOS, Linux). Dal telefono non si raggiungono.
const VIRTUAL_NAME = /virtual|vbox|vmware|vethernet|hyper-v|proton|wireguard|openvpn|tailscale|zerotier|hamachi|wintun|loopback|bluetooth|\btap\b|\btun\b|^(utun|awdl|llw|bridge|vmnet|vboxnet|docker|br-|veth|virbr|tun|tap|wg|zt|lo\d*$)/i;
const PRIVATE_IPV4 = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
// Indirizzi tipici di VirtualBox (host-only) e di Proton VPN.
const KNOWN_VIRTUAL_IP = /^(192\.168\.56\.|10\.2\.0\.)/;

export const PORT = Number(process.env.PC_REMOTE_PORT) || 8790;

function homeInterfaces() {
  const found = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (VIRTUAL_NAME.test(name)) continue;
    for (const net of list ?? []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      if (!PRIVATE_IPV4.test(net.address) || KNOWN_VIRTUAL_IP.test(net.address)) continue;
      found.push(net);
    }
  }
  return found;
}

// Indirizzi IPv4 del PC sulla rete di casa.
export function localIPs() {
  return [...new Set(homeInterfaces().map((net) => net.address))];
}

// Reti a cui è collegato il PC, es. «192.168.1.0/24».
export function localSubnets() {
  const subnets = homeInterfaces().map((net) => {
    const prefix = Number(net.cidr.split('/')[1]);
    const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    const ip = net.address.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
    const base = (ip & mask) >>> 0;
    return `${[24, 16, 8, 0].map((shift) => (base >>> shift) & 255).join('.')}/${prefix}`;
  });
  return [...new Set(subnets)];
}

export function localAddresses() {
  return localIPs().map((ip) => `https://${ip}:${PORT}`);
}
