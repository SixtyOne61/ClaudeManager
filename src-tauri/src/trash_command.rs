//! Sous-commande `trash` : met des fichiers et dossiers à la Corbeille, ou échoue. C'est la
//! commande donnée à Claude par une tâche planifiée *Nettoyer sur place* (voir
//! src/modules/scheduledTasks/prompt.ts et ADR 0016).
//!
//! Jamais de suppression définitive : ce que la Corbeille refuse (trop gros pour elle, disque qui
//! n'en a pas, fichier utilisé) reste en place. La bibliothèque `trash` ne convient pas sous Windows :
//! pour un dossier trop gros, elle affiche « Voulez-vous le supprimer définitivement ? » et attend la
//! réponse (voir [`recycle`]). Sous macOS, `trashItemAtURL` ne supprime jamais.
//!
//! Une ligne par chemin sur la sortie standard, avec sa taille ; code de sortie 1 si l'un échoue
//! (les autres sont traités quand même).

use std::ffi::OsString;
use std::io::Write;
use std::path::{Path, PathBuf};

pub const TRASH_SUBCOMMAND: &str = "trash";

/// Taille d'un fichier ou d'un dossier, sans suivre les liens. Ce qui ne se lit pas compte pour 0.
fn size(path: &Path) -> u64 {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => std::fs::read_dir(path).into_iter().flatten().flatten().map(|e| size(&e.path())).sum(),
        Ok(m) if m.is_file() => m.len(),
        _ => 0,
    }
}

fn human(bytes: u64) -> String {
    let mut value = bytes as f64;
    for unit in ["octets", "Ko", "Mo"] {
        if value < 1024.0 {
            return if unit == "octets" { format!("{bytes} {unit}") } else { format!("{value:.1} {unit}") };
        }
        value /= 1024.0;
    }
    format!("{value:.1} Go")
}

/// Met `path` à la Corbeille ; renvoie sa taille.
fn to_trash(path: &Path) -> Result<u64, String> {
    if let Err(e) = std::fs::symlink_metadata(path) {
        return Err(format!("introuvable ({e})"));
    }
    let bytes = size(path);
    recycle(path)?;
    if std::fs::symlink_metadata(path).is_ok() {
        return Err("toujours en place".into());
    }
    Ok(bytes)
}

#[cfg(not(windows))]
fn recycle(path: &Path) -> Result<(), String> {
    #[allow(unused_mut)]
    let mut context = trash::TrashContext::new();
    // Le Finder, choisi par défaut, demanderait une autorisation et pourrait proposer de supprimer.
    #[cfg(target_os = "macos")]
    trash::macos::TrashContextExtMacos::set_delete_method(&mut context, trash::macos::DeleteMethod::NsFileManager);
    context.delete(path).map_err(|e| e.to_string())
}

/// Le système annonce chaque suppression avant de la faire, et dit si elle passe par la Corbeille.
/// Pour un élément trop gros, il essaie la Corbeille puis annonce une suppression définitive : elle
/// est refusée, ce qui arrête l'opération sans rien supprimer ni rien demander.
#[cfg(windows)]
fn recycle(path: &Path) -> Result<(), String> {
    use windows::Win32::System::Com::{CLSCTX_ALL, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE, CoCreateInstance, CoInitializeEx};
    use windows::Win32::UI::Shell::{
        FOF_ALLOWUNDO, FOF_NO_UI, FOFX_EARLYFAILURE, FOFX_RECYCLEONDELETE, FileOperation, IFileOperation, IFileOperationProgressSink, IShellItem,
        SHCreateItemFromParsingName,
    };
    use windows::core::HSTRING;

    // Chemin complet, avec des `\` : la seule forme que le système accepte ici.
    let full = std::path::absolute(path).map_err(|e| e.to_string())?;
    let refused = std::rc::Rc::new(std::cell::Cell::new(false));
    let done = || -> windows::core::Result<bool> {
        unsafe {
            // Déjà initialisé dans ce thread : sans effet.
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_ALL)?;
            operation.SetOperationFlags(FOF_NO_UI | FOF_ALLOWUNDO | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE)?;
            let guard: IFileOperationProgressSink = guard::RecycleOnly { refused: refused.clone() }.into();
            operation.Advise(&guard)?;
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(full.as_os_str()), None)?;
            operation.DeleteItem(&item, None)?;
            operation.PerformOperations()?;
            Ok(!operation.GetAnyOperationsAborted()?.as_bool())
        }
    }();
    if refused.get() {
        return Err("refusé par la Corbeille (trop gros pour elle, ou disque sans Corbeille)".into());
    }
    match done {
        Ok(true) => Ok(()),
        Ok(false) => Err("opération interrompue (fichier utilisé, ou accès refusé)".into()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(windows)]
#[allow(non_snake_case)] // noms imposés par COM
mod guard {
    use std::{cell::Cell, rc::Rc};
    use windows::Win32::Foundation::E_ABORT;
    use windows::Win32::UI::Shell::{IFileOperationProgressSink, IFileOperationProgressSink_Impl, IShellItem, TSF_DELETE_RECYCLE_IF_POSSIBLE};
    use windows::core::{HRESULT, PCWSTR, Ref, Result, implement};

    /// Refuse toute suppression qui ne passe pas par la Corbeille.
    #[implement(IFileOperationProgressSink)]
    pub struct RecycleOnly {
        pub refused: Rc<Cell<bool>>,
    }

    type Item<'a> = Ref<'a, IShellItem>;

    impl IFileOperationProgressSink_Impl for RecycleOnly_Impl {
        fn PreDeleteItem(&self, flags: u32, _: Item) -> Result<()> {
            if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 != 0 {
                return Ok(());
            }
            self.refused.set(true);
            Err(E_ABORT.into())
        }

        fn StartOperations(&self) -> Result<()> {
            Ok(())
        }
        fn FinishOperations(&self, _: HRESULT) -> Result<()> {
            Ok(())
        }
        fn PreRenameItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostRenameItem(&self, _: u32, _: Item, _: &PCWSTR, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn PreMoveItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostMoveItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn PreCopyItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostCopyItem(&self, _: u32, _: Item, _: Item, _: &PCWSTR, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn PostDeleteItem(&self, _: u32, _: Item, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn PreNewItem(&self, _: u32, _: Item, _: &PCWSTR) -> Result<()> {
            Ok(())
        }
        fn PostNewItem(&self, _: u32, _: Item, _: &PCWSTR, _: &PCWSTR, _: u32, _: HRESULT, _: Item) -> Result<()> {
            Ok(())
        }
        fn UpdateProgress(&self, _: u32, _: u32) -> Result<()> {
            Ok(())
        }
        fn ResetTimer(&self) -> Result<()> {
            Ok(())
        }
        fn PauseTimer(&self) -> Result<()> {
            Ok(())
        }
        fn ResumeTimer(&self) -> Result<()> {
            Ok(())
        }
    }
}

/// Lignes à afficher, et vrai si tout est à la Corbeille.
fn trash_all(paths: &[PathBuf]) -> (Vec<String>, bool) {
    if paths.is_empty() {
        return (vec!["ERREUR : aucun chemin donné".into()], false);
    }
    let mut ok = true;
    let lines = paths
        .iter()
        .map(|p| match to_trash(p) {
            Ok(bytes) => format!("OK, à la Corbeille ({}) : {}", human(bytes), p.display()),
            Err(e) => {
                ok = false;
                format!("ERREUR, laissé en place : {} : {e}", p.display())
            }
        })
        .collect();
    (lines, ok)
}

/// `args` : chemins, relatifs au dossier courant ou complets. Renvoie le code de sortie.
pub fn run(args: impl Iterator<Item = OsString>) -> i32 {
    let (lines, ok) = trash_all(&args.map(PathBuf::from).collect::<Vec<_>>());
    // Sortie fermée : le code de sortie suffit.
    let _ = writeln!(std::io::stdout(), "{}", lines.join("\n"));
    if ok { 0 } else { 1 }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(tmp.path().join("a/b")).unwrap();
        std::fs::write(tmp.path().join("a/x"), [0; 1000]).unwrap();
        std::fs::write(tmp.path().join("a/b/y"), [0; 536]).unwrap();
        assert_eq!(size(&tmp.path().join("a")), 1536);
        assert_eq!(size(&tmp.path().join("absent")), 0);
        assert_eq!([human(12), human(1536), human(5 << 20), human(3 << 30)], ["12 octets", "1.5 Ko", "5.0 Mo", "3.0 Go"]);
    }

    #[test]
    fn missing_path_is_a_failure() {
        let tmp = tempfile::tempdir().unwrap();
        let (lines, ok) = trash_all(&[tmp.path().join("absent")]);
        assert!(!ok);
        assert!(lines[0].starts_with("ERREUR, laissé en place : "), "{lines:?}");
        assert!(!trash_all(&[]).1);
    }

    /// À lancer à la main (`cargo test trash_command -- --ignored`) : utilise la vraie Corbeille.
    /// Le fichier trop gros est creux : il n'occupe presque rien sur le disque.
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn real_recycle_bin() {
        let tmp = tempfile::tempdir().unwrap();
        let (small, big) = (tmp.path().join("node_modules"), tmp.path().join("target"));
        for d in [&small, &big] {
            std::fs::create_dir(d).unwrap();
        }
        std::fs::write(small.join("a.js"), "1").unwrap();
        let huge = big.join("creux.bin");
        std::fs::write(&huge, "").unwrap();
        assert!(crate::vcs::run("fsutil", &["sparse", "setflag", &huge.to_string_lossy()], tmp.path(), None).unwrap().ok);
        std::fs::OpenOptions::new().write(true).open(&huge).unwrap().set_len(8 << 40).unwrap();

        let (lines, ok) = trash_all(&[big.clone(), small.clone()]);
        assert!(!ok);
        assert!(lines[0].contains("refusé par la Corbeille"), "{lines:?}");
        assert!(huge.exists(), "supprimé définitivement");
        assert!(!small.exists());
        let parent = std::path::absolute(tmp.path()).unwrap();
        let items: Vec<_> = trash::os_limited::list().unwrap().into_iter().filter(|i| i.original_parent == parent).collect();
        assert_eq!(items.len(), 1);
        trash::os_limited::restore_all(items).unwrap();
        assert_eq!(std::fs::read_to_string(small.join("a.js")).unwrap(), "1");
    }
}
