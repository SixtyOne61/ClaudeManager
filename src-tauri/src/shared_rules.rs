//! Règles écrites à la fois ici et dans l'interface : bornes des réglages, fenêtre de contexte
//! d'un modèle, langues exécutables, nom d'agent valide. L'interface lit ses valeurs dans
//! src/sharedRules.json ; ce test vérifie que le Rust donne les mêmes, et rejoue les cas du
//! fichier (aussi rejoués par src/__tests__/sharedRules.test.ts).

use serde_json::Value;

fn rules() -> Value {
    serde_json::from_str(include_str!("../../src/sharedRules.json")).unwrap()
}

fn range(v: &Value) -> (u32, u32) {
    let n = |k: &str| u32::try_from(v[k].as_u64().unwrap()).unwrap();
    (n("min"), n("max"))
}

#[test]
fn bounds_and_defaults_match_the_interface() {
    let r = rules();
    assert_eq!(range(&r["contextThreshold"]), crate::suggestions::CONTEXT_THRESHOLD_RANGE);
    assert_eq!(r["contextThreshold"]["default"], crate::config::DEFAULT_CONTEXT_THRESHOLD);
    assert_eq!(r["contextTiers"], serde_json::json!(crate::suggestions::CONTEXT_TIERS));
    assert_eq!(range(&r["cacheAlertPercent"]), crate::config::CACHE_ALERT_PERCENT_RANGE);
    assert_eq!(r["cacheAlertPercent"]["default"], crate::config::DEFAULT_CACHE_ALERT_PERCENT);
    assert_eq!(r["fallbackContextWindow"], crate::suggestions::FALLBACK_CONTEXT_WINDOW);
    assert_eq!(range(&r["archiveTrashDays"]), (crate::archive_purge::DAYS_MIN, crate::archive_purge::DAYS_MAX));
    assert_eq!(range(&r["skillWindowDays"]), crate::config::SKILL_WINDOW_RANGE);
    assert_eq!(range(&r["skillThreshold"]), crate::config::SKILL_THRESHOLD_RANGE);
}

#[test]
fn runnable_languages_match_the_interface() {
    let r = rules();
    let langs: Vec<&str> = r["runnableLangs"].as_array().unwrap().iter().map(|l| l.as_str().unwrap()).collect();
    let rust: Vec<&str> = crate::run::LANGS.iter().flat_map(|(_, names)| names.iter().copied()).collect();
    assert_eq!(langs, rust);
}

#[test]
fn shared_cases() {
    let r = rules();
    for c in r["cases"]["contextWindow"].as_array().unwrap() {
        let id = c[0].as_str().unwrap();
        assert_eq!(crate::conversation::context_window(id), c[1].as_u64(), "{id}");
    }
    for c in r["cases"]["agentName"].as_array().unwrap() {
        let name = c[0].as_str().unwrap();
        assert_eq!(crate::review::agents::valid_name(name), c[1].as_bool().unwrap(), "{name:?}");
    }
}
