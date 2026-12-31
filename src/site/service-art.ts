export const artwork = (key: string) => Math.max(0, ['stock', 'nutrition', 'sachets', 'lab'].indexOf(key))
// The four approved I1 drawings are static. Never insert CMS strings as markup.
const drawings = [
    `<path fill="#fff" d="M21 36 45 24h52v66H21z"/>
     <path fill="var(--sv-wash)" d="m77 36 20-12v65L77 101z"/>
     <path fill="white" d="M21 36h56v65H21z"/>
     <path fill="var(--sv-fill)" d="M21 76h56v13H21z"/>
     <path d="M33 50h13m-6.5-6.5v13m-6.5 9h30"/>
     <g class="sv-blister"><g transform="rotate(15 106 74)">
       <rect x="84" y="43" width="44" height="65" rx="6" fill="var(--sv-pale)"/>
       <g fill="var(--sv-mid)"><circle cx="97" cy="56" r="5.7"/><circle cx="115" cy="56" r="5.7"/><circle cx="97" cy="75" r="5.7"/><circle cx="115" cy="75" r="5.7"/><circle cx="97" cy="94" r="5.7"/><circle cx="115" cy="94" r="5.7"/></g>
     </g></g>`,
    `<g class="sv-leaf">
       <path d="M90 62Q99 25 135 24Q128 57 90 62Z" fill="var(--sv-fill)"/>
       <path d="M86 72q6-22 36-39M98 50l13-2"/>
     </g>
     <path d="M45 36v6q-14 5-14 16v37q0 10 10 10h43q10 0 10-10V58q0-11-14-16v-6" fill="white"/>
     <rect x="38" y="23" width="49" height="14" rx="3" fill="#fff"/>
     <path d="M45 28v4m7-4v4m7-4v4m7-4v4m7-4v4m7-4v4"/>
     <path d="M31 60h63v31H31z" fill="var(--sv-wash)"/>
     <path d="M52 77q5-15 21-10-3 15-21 10Zm-3 4 17-10"/>
     <g transform="rotate(-37 104 94)"><rect x="83" y="84" width="43" height="20" rx="10" fill="#fff"/>
     <path fill="var(--sv-fill)" d="M104 84h12a10 10 0 0 1 0 20h-12z"/></g>`,
    `<g class="sv-sachet"><g transform="rotate(-12 37 70)">
      <path d="M28 26h43v75H28z" fill="var(--sv-pale)"/>
      <path d="M28 33h43M28 94h43"/>
     </g></g>
     <g transform="rotate(7 68 70)">
      <path d="M49 21h43v79H49z" fill="#fff"/>
      <path d="M49 29h43M49 92h43M60 42h21M60 50h10"/>
      <path d="M49 76q13-13 43-14v14q-22 0-43 10z" fill="var(--sv-fill)"/>
     </g>
     <path d="M68 78h67q-3 24-24 28H92Q72 102 68 78Z" fill="var(--sv-wash)"/>
     <path d="M73 78q9-3 15-10t17-4l24 14Z" fill="#fff"/>
     <path class="sv-spoon" d="M108 66l18-22q3-4 7 0t0 7l-19 18"/>
     <path d="M70 86h63M89 106h25"/>`,
    `<path fill="#fff" d="M48 28v27l-25 39q-7 12 8 12h62q15 0 8-12L76 55V28z"/>
     <rect x="42" y="20" width="40" height="9" rx="3" fill="var(--sv-wash)"/>
     <path d="M48 39h11m-11 9h7"/>
     <path d="M37 73q12 6 26 0t25 1l13 20q7 12-8 12H31q-15 0-8-12z" fill="var(--sv-fill)"/>
     <g class="sv-bubbles" fill="#fff"><circle cx="52" cy="90" r="4"/><circle cx="68" cy="82" r="3"/><circle cx="62" cy="62" r="3"/></g>
     <path d="M101 48v9l-7 8v34q0 7 7 7h21q7 0 7-7V65l-7-8v-9z" fill="white"/>
     <rect x="97" y="38" width="29" height="10" rx="2" fill="var(--sv-mid)"/>
     <path d="M94 71h35v22H94z" fill="var(--sv-wash)"/><path d="M106 82h11m-5.5-5.5v11"/>`
  ]
export const serviceIcon = (key: string) =>
  '<svg class="sv-drawing" focusable="false" aria-hidden="true" viewBox="0 0 152 128">' +
  '<circle class="sv-disc" cx="76" cy="64" r="61"/>' +
  '<g fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.15">' +
  drawings[artwork(key)] + '</g></svg>'
