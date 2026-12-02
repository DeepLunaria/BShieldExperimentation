# NoMount Bypass for BShield

This module is a workaround used for NoMount bypass for BShield.

## WebUI

Open this module from the **KernelSU** or **APatch** manager (tap the module → *Open*) to manage the
target app list without editing scripts.

- Tick the apps you want BShield-protected apps to stop seeing root traces for, then tap **Save & Apply**.
- Config is stored at `/data/adb/nm_bypass/packages.txt` (one package per line), kept across updates.
- The module's default packages (hard-coded in `boot-completed.sh`) show as **locked** and are always applied.
- Deselecting an app removes its rules via `nm rule del` immediately — no reboot needed.
- The Action button re-applies all rules (useful after NoMount's own *clear rules*, which wipes everything).

> [!NOTE]
> This module does **not** appear in NoMount's own module list: that list only shows modules that inject
> files from a `system/` folder. This module adds whiteout rules directly, so it has nothing to inject.
> Its rules are visible via `nm rule list`.

## Notes

- You must have NoMount latest version intergrated in the kernel ([7046c7a](https://github.com/maxsteeel/nomount/tree/7046c7ad3ee0bf4ae66e80f6b93b1e30db0cb4e3) and upper)
- If you see your BShield protected app not working, please check [docs/DETECTION.md](../docs/DETECTION.md)
- It maybe cause some problem in some app, you you see so, please unmount your app you want to using

## Disclaimer

This project is for educational purposes only. The intention is to highlight the weaknesses of current security solutions and to encourage the development of better, more reliable alternatives. Use this information responsibly. Do NOT use this for malicious intent. I am not responsible for the actions taken by users of this module or project.
