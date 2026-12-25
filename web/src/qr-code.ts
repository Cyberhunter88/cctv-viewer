import {encode} from 'uqr';

/** Draws a QR code as SVG in this browser. Its content may be secret and must not reach another service. */
export function qrCode(text: string, label: string): SVGSVGElement {
  // The standard asks for a quiet zone of four modules around the code.
  const {data, size} = encode(text, {ecc: 'M', border: 4});
  let d = '';
  data.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) d += `M${x} ${y}h1v1h-1z`;
  }));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.setAttribute('shape-rendering', 'crispEdges');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
