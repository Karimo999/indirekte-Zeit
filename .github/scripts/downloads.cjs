// Einfache Downloads fuer ein Release: zwei Dateien mit festem, klarem Namen und eine kurze Anleitung.
// Die Links ".../releases/latest/download/Indirekte-Zeit-Windows.exe" und "...-Mac.dmg" zeigen so immer
// auf die neueste Version. Die uebrigen Dateien (mit Versionsnummer, latest.json, .sig, .tar.gz) brauchen
// die installierten Apps fuer ihre automatischen Updates; sie bleiben unveraendert.
const KOPIEN = [
  { name: 'Indirekte-Zeit-Windows.exe', quelle: /_x64-setup\.exe$/i, typ: 'application/vnd.microsoft.portable-executable' },
  { name: 'Indirekte-Zeit-Mac.dmg', quelle: /_universal\.dmg$/i, typ: 'application/x-apple-diskimage' },
];

// tag: Name des Tags (v1.7.0). Wird beim Aendern mitgegeben – sonst setzt GitHub bei Entwuerfen
// einen Platzhalter („untagged-…“) und das Release bekommt keinen richtigen Tag.
module.exports = async ({ github, context, core, release_id, tag }) => {
  const { owner, repo } = context.repo;
  const assets = await github.paginate(github.rest.repos.listReleaseAssets, { owner, repo, release_id, per_page: 100 });
  for (const k of KOPIEN) {
    const quelle = assets.find((a) => k.quelle.test(a.name));
    if (!quelle) {
      core.setFailed(`Für ${k.name} fehlt die Datei im Release.`);
      return false;
    }
    const alt = assets.find((a) => a.name === k.name);
    if (alt) await github.rest.repos.deleteReleaseAsset({ owner, repo, asset_id: alt.id });
    const { data } = await github.rest.repos.getReleaseAsset({
      owner, repo, asset_id: quelle.id, headers: { accept: 'application/octet-stream' },
    });
    const inhalt = Buffer.from(data);
    await github.rest.repos.uploadReleaseAsset({
      owner, repo, release_id, name: k.name, data: inhalt,
      headers: { 'content-type': k.typ, 'content-length': inhalt.length },
    });
    core.info(`${k.name}: Kopie von ${quelle.name} (${inhalt.length} Bytes)`);
  }

  const basis = `https://github.com/${owner}/${repo}/releases/latest/download`;
  const body = [
    '## Herunterladen',
    '',
    '### Windows-Computer',
    `**[Indirekte-Zeit-Windows.exe herunterladen](${basis}/Indirekte-Zeit-Windows.exe)**`,
    '',
    '1. Die heruntergeladene Datei öffnen (Doppelklick).',
    '2. Falls Windows warnt: auf „Weitere Informationen“ und dann auf „Trotzdem ausführen“ klicken.',
    '3. Fertig – „Indirekte Zeit“ steht danach im Startmenü.',
    '',
    '### Mac (Apple)',
    `**[Indirekte-Zeit-Mac.dmg herunterladen](${basis}/Indirekte-Zeit-Mac.dmg)**`,
    '',
    '1. Die heruntergeladene Datei öffnen (Doppelklick).',
    '2. „Indirekte Zeit“ in den Ordner „Programme“ ziehen.',
    '3. Beim ersten Start meldet sich der Mac: Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“.',
    '',
    'Danach kommen Updates automatisch: Die App fragt beim Start, ob sie sich aktualisieren soll.',
    '',
    '<sub>Die übrigen Dateien unten braucht man nicht – sie sind für die automatischen Updates.</sub>',
  ].join('\n');
  await github.rest.repos.updateRelease({ owner, repo, release_id, body, ...(tag ? { tag_name: tag } : {}) });
  return true;
};
