//! Lecture ligne à ligne des `.jsonl` de Claude Code, partagée par tous les lecteurs.

use std::fs::File;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::Path;

/// Champ texte `key` d'une ligne décodée.
pub fn str_at<'a>(v: &'a serde_json::Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(serde_json::Value::as_str)
}

/// Lit les lignes complètes d'un `.jsonl` en tenant la position et le numéro de la ligne.
/// Une ligne en UTF-8 invalide est sautée (et comptée dans `invalid`) ; une dernière ligne
/// sans retour à la ligne (en cours d'écriture) arrête la lecture sans être comptée : `pos`
/// et `line` restent avant elle, pour la relire la fois suivante.
pub struct Lines {
    reader: BufReader<File>,
    buf: Vec<u8>,
    /// Position du début de la prochaine ligne.
    pub pos: u64,
    /// Numéro de la prochaine ligne.
    pub line: u32,
    /// Lignes sautées car en UTF-8 invalide.
    pub invalid: u32,
    /// La lecture s'est arrêtée sur une erreur d'E/S (fichier verrouillé, tronqué…).
    pub io_error: bool,
}

impl Lines {
    /// Tout le fichier. None : fichier illisible.
    pub fn open(path: &Path) -> Option<Self> {
        File::open(path).ok().map(|f| Self::new(f, 0, 0))
    }

    /// À partir de l'octet `pos`, début de la ligne numérotée `line`. None : déplacement
    /// impossible.
    pub fn at(mut file: File, pos: u64, line: u32) -> Option<Self> {
        file.seek(SeekFrom::Start(pos)).ok()?;
        Some(Self::new(file, pos, line))
    }

    fn new(file: File, pos: u64, line: u32) -> Self {
        let reader = BufReader::with_capacity(256 * 1024, file);
        Self { reader, buf: Vec::new(), pos, line, invalid: 0, io_error: false }
    }

    /// Prochaine ligne complète : `(position de son début, son numéro, son texte)`, retour à
    /// la ligne compris. None : fin du fichier, ligne en cours d'écriture ou erreur d'E/S.
    pub fn next_line(&mut self) -> Option<(u64, u32, &str)> {
        loop {
            self.buf.clear();
            match self.reader.read_until(b'\n', &mut self.buf) {
                Ok(0) => return None,
                Ok(_) => {}
                Err(_) => {
                    self.io_error = true;
                    return None;
                }
            }
            if self.buf.last() != Some(&b'\n') {
                return None;
            }
            let (pos, line) = (self.pos, self.line);
            self.pos += self.buf.len() as u64;
            self.line += 1;
            if std::str::from_utf8(&self.buf).is_ok() {
                // Reconvertie : rendre le texte de la première conversion depuis la boucle est refusé
                // par le vérificateur d'emprunts.
                return std::str::from_utf8(&self.buf).ok().map(|text| (pos, line, text));
            }
            self.invalid += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_invalid_utf8_and_stops_before_partial_line() {
        let path = std::env::temp_dir().join(format!("cm-jsonl-{}.jsonl", std::process::id()));
        std::fs::write(&path, b"a\n\xff\nbc\nd").unwrap();
        let mut lines = Lines::open(&path).unwrap();
        let mut got = Vec::new();
        while let Some((pos, no, text)) = lines.next_line() {
            got.push((pos, no, text.to_string()));
        }
        assert_eq!(got, vec![(0, 0, "a\n".to_string()), (4, 2, "bc\n".to_string())]);
        assert_eq!((lines.pos, lines.line, lines.invalid, lines.io_error), (7, 3, 1, false));
        let mut resumed = Lines::at(File::open(&path).unwrap(), 4, 2).unwrap();
        assert_eq!(resumed.next_line().map(|(p, n, _)| (p, n)), Some((4, 2)));
        std::fs::remove_file(&path).ok();
    }
}
