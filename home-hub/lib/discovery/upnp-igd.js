'use strict';
// Ask the router (UPnP Internet Gateway Device) which ports it has opened to the internet, and for whom.
const { fetchText } = require('./http');

const WAN_SERVICES = /WANIPConnection|WANPPPConnection/i;

function soapBody(serviceType, action, args) {
  const inner = Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('');
  return `<?xml version="1.0"?>\n<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${serviceType}">${inner}</u:${action}></s:Body></s:Envelope>`;
}

async function soap(location, svc, action, args = {}) {
  const url = new URL(svc.controlURL, location).href;
  const r = await fetchText(url, {
    method: 'POST', timeout: 3000,
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${svc.serviceType}#${action}"` },
    body: soapBody(svc.serviceType, action, args),
  });
  if (!r.ok || r.status !== 200) return null;
  const get = (n) => { const m = r.body.match(new RegExp(`<(?:\\w+:)?${n}>([^<]*)<`, 'i')); return m ? m[1] : null; };
  return { get, body: r.body };
}

/** Returns { externalIp, mappings:[{external, internalIp, internalPort, protocol, description, enabled}] } or null. */
async function inspect(ssdpEntry) {
  for (const d of (ssdpEntry && ssdpEntry.descriptions) || []) {
    const svc = d.services.find((s) => WAN_SERVICES.test(s.serviceType || '') && s.controlURL);
    if (!svc) continue;
    const ext = await soap(d.location, svc, 'GetExternalIPAddress');
    const mappings = [];
    for (let i = 0; i < 64; i++) {
      const r = await soap(d.location, svc, 'GetGenericPortMappingEntry', { NewPortMappingIndex: i });
      if (!r) break;
      mappings.push({
        external: Number(r.get('NewExternalPort')),
        protocol: r.get('NewProtocol'),
        internalIp: r.get('NewInternalClient'),
        internalPort: Number(r.get('NewInternalPort')),
        description: r.get('NewPortMappingDescription'),
        enabled: r.get('NewEnabled') !== '0',
      });
    }
    return { externalIp: ext ? ext.get('NewExternalIPAddress') : null, mappings, controlService: svc.serviceType };
  }
  return null;
}

module.exports = { inspect };
