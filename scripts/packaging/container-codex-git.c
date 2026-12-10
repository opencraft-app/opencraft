#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/landlock.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef LANDLOCK_ACCESS_FS_TRUNCATE
#define LANDLOCK_ACCESS_FS_TRUNCATE (1ULL << 14)
#endif

static const uint64_t read_tree = LANDLOCK_ACCESS_FS_READ_DIR | LANDLOCK_ACCESS_FS_READ_FILE;
static const uint64_t execute_tree = LANDLOCK_ACCESS_FS_READ_DIR | LANDLOCK_ACCESS_FS_READ_FILE | LANDLOCK_ACCESS_FS_EXECUTE;

static int contains_path(const char *root, const char *path) {
    size_t size = strlen(root);
    return strcmp(root, "/") == 0 || (strncmp(root, path, size) == 0 && (path[size] == '\0' || path[size] == '/'));
}

static int protected_path(const char *cwd, const char *variable) {
    const char *value = getenv(variable);
    if (value == NULL || value[0] != '/') return 0;
    char *root = realpath(value, NULL);
    int overlap = root && (contains_path(root, cwd) || contains_path(cwd, root));
    free(root);
    return overlap;
}

static int allow_path(int rules, const char *path, uint64_t access, int optional) {
    int parent = open(path, O_PATH | O_CLOEXEC);
    if (parent < 0) return optional && errno == ENOENT ? 0 : -1;
    struct landlock_path_beneath_attr rule = { .parent_fd = parent, .allowed_access = access };
    int result = syscall(SYS_landlock_add_rule, rules, LANDLOCK_RULE_PATH_BENEATH, &rule, 0);
    close(parent);
    return result;
}

/* Only the Native AppServer's internal Git metadata workload uses this path.
 * Running Git interactively in a Hands workspace does not use this executable. */
int main(int argc, char **argv) {
    (void)argc;
    int abi = syscall(SYS_landlock_create_ruleset, NULL, 0, LANDLOCK_CREATE_RULESET_VERSION);
    char *cwd = getcwd(NULL, 0);
    if (abi < 3 || cwd == NULL || strcmp(cwd, "/") == 0) return 126;
    const char *private_paths[] = { "CODEX_HOME", "OPENCRAFT_DATA_DIR", "OPENCRAFT_EXECUTION_DIR",
        "OPENCRAFT_GIT_RUNTIME_DIRECTORY", "OPENCRAFT_AGENT_RUN_DIR", "HOME", NULL };
    for (const char **name = private_paths; *name; name++)
        if (protected_path(cwd, *name)) return 126;

    struct landlock_ruleset_attr attr = { .handled_access_fs = execute_tree |
        LANDLOCK_ACCESS_FS_WRITE_FILE | LANDLOCK_ACCESS_FS_TRUNCATE | LANDLOCK_ACCESS_FS_REMOVE_DIR |
        LANDLOCK_ACCESS_FS_REMOVE_FILE | LANDLOCK_ACCESS_FS_MAKE_CHAR | LANDLOCK_ACCESS_FS_MAKE_DIR |
        LANDLOCK_ACCESS_FS_MAKE_REG | LANDLOCK_ACCESS_FS_MAKE_SOCK | LANDLOCK_ACCESS_FS_MAKE_FIFO |
        LANDLOCK_ACCESS_FS_MAKE_BLOCK | LANDLOCK_ACCESS_FS_MAKE_SYM | LANDLOCK_ACCESS_FS_REFER };
    int rules = syscall(SYS_landlock_create_ruleset, &attr, sizeof(attr), 0);
    if (rules < 0 || allow_path(rules, cwd, read_tree, 0) != 0) return 126;
    free(cwd);
    const char *system[] = { "/usr/bin", "/usr/lib", "/lib", "/lib64", "/usr/share/locale", NULL };
    for (const char **path = system; *path; path++)
        if (allow_path(rules, *path, execute_tree, 1) != 0) return 126;
    if (allow_path(rules, "/etc/ld.so.cache", LANDLOCK_ACCESS_FS_READ_FILE, 1) != 0 ||
        allow_path(rules, "/dev/null", LANDLOCK_ACCESS_FS_READ_FILE, 0) != 0 ||
        prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 || syscall(SYS_landlock_restrict_self, rules, 0) != 0)
        return 126;
    close(rules);
    if (syscall(SYS_close_range, 3U, ~0U, 0) != 0) return 126;
    if (clearenv() != 0 || setenv("PATH", "/usr/bin:/bin", 1) != 0 || setenv("LC_ALL", "C.UTF-8", 1) != 0 ||
        setenv("GIT_CONFIG_NOSYSTEM", "1", 1) != 0 || setenv("GIT_CONFIG_GLOBAL", "/dev/null", 1) != 0 ||
        setenv("GIT_OPTIONAL_LOCKS", "0", 1) != 0 || setenv("GIT_ALLOW_PROTOCOL", "", 1) != 0 ||
        setenv("GIT_TERMINAL_PROMPT", "0", 1) != 0)
        return 126;
    execv("/usr/bin/git", argv);
    return 126;
}
