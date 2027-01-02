// Bật git hook của repo (.githooks). Bỏ qua lặng lẽ nếu không có git / không phải repo (vd. bản tải zip).
try { require("child_process").execSync("git config core.hooksPath .githooks", { stdio: "ignore" }); } catch (_) { /* không sao */ }
