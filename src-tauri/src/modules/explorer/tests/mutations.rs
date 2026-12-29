use super::*;

fn root_for(path: &Path) -> Root {
    let canonical = path.canonicalize().unwrap();
    let display = to_canon(&canonical);
    Root::new(
        "1".into(),
        "test".into(),
        display.clone(),
        canonical,
        WorkspaceEnv::Local,
        Explorer::new(display, Preferences::default()),
    )
}

#[test]
fn leaving_the_project_keeps_explorer_in_the_space_without_granting_the_parent() {
    let parent = tempfile::tempdir().unwrap();
    let project = parent.path().join("project");
    let child = project.join("src");
    std::fs::create_dir_all(&child).unwrap();
    let registry = WorkspaceRegistry::default();
    let authorized = registry.authorize(&project).unwrap();
    let local = WorkspaceEnv::Local;
    let cwd = to_canon(parent.path());
    let root = to_canon(&project);

    assert!(matches!(
        resolve_authorized_root(&cwd, &local, &registry),
        Err(RootError::Unauthorized(_))
    ));
    let opened = open_root(cwd.clone(), &local, &registry, |requested| {
        assert_eq!(requested, cwd);
        Some(root.clone())
    })
    .unwrap();
    assert_eq!(opened, (root, authorized));
    assert!(!registry.is_authorized(&parent.path().canonicalize().unwrap()));

    let next = open_root(to_canon(&child), &local, &registry, |_| unreachable!()).unwrap();
    assert_eq!(next.0, to_canon(&child));
}

#[test]
fn explorer_checks_the_space_root_and_preserves_other_open_errors() {
    let parent = tempfile::tempdir().unwrap();
    let other = tempfile::tempdir().unwrap();
    let registry = WorkspaceRegistry::default();
    let local = WorkspaceEnv::Local;
    let cwd = to_canon(parent.path());
    for fallback in [None, Some(cwd.clone()), Some(to_canon(other.path()))] {
        let error = open_root(cwd.clone(), &local, &registry, |_| fallback).unwrap_err();
        assert!(error.starts_with("workspace root is not authorized:"));
    }
    registry.authorize(other.path()).unwrap();
    let missing = to_canon(parent.path().join("missing"));
    let error = open_root(missing, &local, &registry, |_| unreachable!()).unwrap_err();
    assert!(error.starts_with("workspace root is not accessible:"));
    assert!(open_root(cwd, &local, &registry, |_| Some("../other".into())).is_err());
}

#[test]
fn nested_create_updates_actual_parent_and_deepest_existing_ancestor() {
    let temp = tempfile::tempdir().unwrap();
    std::fs::create_dir(temp.path().join("build")).unwrap();
    let root = root_for(temp.path());
    let existing = model::join_path(&root.display, "build");
    let nested = model::join_path(&existing, "intermediate");
    let leaf = model::join_path(&nested, "created");
    assert_eq!(
        create_ancestor(&root, &root.parent(&leaf)).unwrap(),
        existing
    );
    create_dir(&resolve_path(&leaf, &root.workspace)).unwrap();
    assert_eq!(create_ancestor(&root, &root.parent(&leaf)).unwrap(), nested);
}

#[test]
fn trash_prunes_a_real_directory_child() {
    let temp = tempfile::tempdir().unwrap();
    std::fs::create_dir(temp.path().join("dir")).unwrap();
    std::fs::write(temp.path().join("dir/file"), "file").unwrap();
    let root = root_for(temp.path());
    let dir = model::join_path(&root.display, "dir");
    let file = model::join_path(&dir, "file");
    assert_eq!(plan_trash(&root, vec![dir.clone(), file]), [dir]);
}

#[cfg(unix)]
#[test]
fn trash_keeps_a_directory_symlink_child_and_orders_it_before_the_link() {
    let temp = tempfile::tempdir().unwrap();
    std::fs::create_dir(temp.path().join("target")).unwrap();
    std::fs::write(temp.path().join("target/file"), "file").unwrap();
    std::os::unix::fs::symlink("target", temp.path().join("alias")).unwrap();
    let root = root_for(temp.path());
    let alias = model::join_path(&root.display, "alias");
    let file = model::join_path(&alias, "file");
    assert_eq!(
        plan_trash(&root, vec![alias.clone(), file.clone()]),
        [file, alias]
    );
}
