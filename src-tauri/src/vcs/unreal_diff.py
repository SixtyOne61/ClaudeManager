# Exécuté dans l'éditeur Unreal ouvert par vcs/unreal.rs (Python Remote Execution), précédé de
# `_cm = {"old": ..., "new": ...}` : chemins absolus du fichier « avant » (nom#rev.uasset) et du
# fichier du workspace. Ouvre la même fenêtre que « Diff against Depot ».
def _cm_diff(old_src, new_file):
    import os
    import re
    import shutil
    import time

    import unreal

    stem, ext = os.path.splitext(os.path.basename(old_src))
    name, _, rev = stem.partition("#")
    # L'éditeur ne charge pas un nom avec '#' ni hors des dossiers montés : copie sous
    # Saved/Diff/ (monté en /Temp/Diff/), comme le fait `UnrealEditor -diff`.
    tag = re.sub(r"[^A-Za-z0-9_]", "_", rev) if rev else str(int(time.time()))
    copy = "%s-%s" % (name, tag)
    old_pkg = unreal.find_package("/Temp/Diff/" + copy)
    if old_pkg is None:
        saved = unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir())
        diff_dir = os.path.join(saved, "Diff")
        os.makedirs(diff_dir, exist_ok=True)
        shutil.copyfile(old_src, os.path.join(diff_dir, copy + ext))
        old_pkg = unreal.load_package("/Temp/Diff/" + copy)
    if old_pkg is None:
        raise RuntimeError("Unable to load the base version: " + old_src)
    old_asset = unreal.find_object(old_pkg, name)
    if old_asset is None:
        raise RuntimeError("No asset named %s in %s" % (name, old_src))

    # Le fichier du workspace correspond à un paquet monté : celui que l'éditeur a en mémoire.
    new_pkg = unreal.load_package(new_file)
    if new_pkg is None:
        raise RuntimeError("Unable to load the workspace file: " + new_file)
    new_asset = unreal.find_object(new_pkg, os.path.splitext(os.path.basename(new_file))[0])
    if new_asset is None:
        raise RuntimeError("No asset found in " + new_file)

    old_rev = unreal.RevisionInfo()
    if rev:
        old_rev.set_editor_property("revision", rev)
    unreal.AssetToolsHelpers.get_asset_tools().diff_assets(old_asset, new_asset, old_rev, unreal.RevisionInfo())


_cm_diff(_cm["old"], _cm["new"])
del _cm, _cm_diff
