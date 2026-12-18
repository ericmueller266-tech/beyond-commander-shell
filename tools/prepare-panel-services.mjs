import fs from 'node:fs';
import path from 'node:path';
const dir = path.resolve(process.argv[2], 'src');
const file = path.join(dir, 'server.js');
const source = fs.readFileSync(file, 'utf8');
const handler = 'const handler = async (req, res) => {';
const gate = 'if (!extensionMedia && !req[LAN_AUTH] && !localRequestAllowed(req, PORT))';
const picker = "if (pathname.startsWith('/api/picker/')) {";
if (source.split(handler).length!==2 || source.split(picker).length!==2 ||
    source.indexOf(gate)<source.indexOf(handler) || source.indexOf(gate)>source.indexOf(picker) ||
    source.includes('nativePanelService')) throw Error('Unexpected Signal request handler');
const init = `import {panelServices} from './panel-services.mjs';
const nativePanelService = process.env.BEYOND_PANEL_SERVICES==='1' && !process.stdin.isTTY && !process.stdout.isTTY
  ? panelServices(process.stdin, process.stdout) : null;
delete process.env.BEYOND_PANEL_SERVICES;
`;
const route = `if (!req[LAN_AUTH] && nativePanelService && await nativePanelService(req,res,url,sendJson)) return;
    `;
fs.copyFileSync(new URL('../installer/panel-services.mjs',import.meta.url),path.join(dir,'panel-services.mjs'));
fs.writeFileSync(file,init+source.replace(picker,route+picker));
