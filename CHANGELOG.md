# Changelog

## Unreleased

- A **Network** meter shows download and upload speed. It counts your network devices, not VPN, bridge or container interfaces, so nothing is counted twice.
- Every meter shows a graph of the last minute in place of its bar.

## 1.1.2

- The marketplace update script no longer fetches from GitHub; it only reads commit IDs. The plugin itself is the same as 1.1.1.

## 1.1.1

- A program whose name contains `%1` or `%2` now shows its real name in the list and in the stop dialog.

After updating, restart the shell (`omarchy restart shell`) so it loads the new panel.

## 1.1.0

- The process list now shows programs, not processes: processes sharing a name are added up into one row, so a browser's dozens of processes read as one line (`brave ×33`). Stopping a program stops all of its processes, with the same confirmation and force-kill steps as before.
- Memory shows as a size (`790 MiB`, `2.6 GiB`) rather than a percentage. For a program split across several processes it counts memory they share once, not once per process, so a browser reads as what closing it would free rather than several times that.
- Click the **CPU** or **Memory** heading to sort by it. The list now starts sorted by memory.
- The list shows the 12 heaviest programs, so it fits without much scrolling.
- The **Stop** heading is gone; the stop button on each row is enough.
- The GPU meter now shows how busy the GPU is, on NVIDIA's driver and on AMD, with its temperature beside the name (`GPU · 42°C`). The CPU meter shows its temperature the same way, so the separate temperature rows are gone and the panel is shorter.
- **Open btop** at the bottom of the panel opens `btop`, or brings it forward if it's already open.

After updating, restart the shell (`omarchy restart shell`) so it loads the new panel.

## 1.0.1

- On a machine with an AMD card and AMD graphics built into the CPU, the GPU temperature is now the card's even when the BIOS gives the CPU's graphics more memory than the card has. Built-in graphics are now recognised by the sensor only they have, not by memory size.

## 1.0.0

First release.

- CPU and memory in the bar, or CPU, memory or CPU temperature alone, or just an icon. Right-click or use `cycleLabel` to switch.
- A detail panel with CPU, memory, swap, CPU temperature and GPU temperature meters, load average, core count and uptime.
- The 50 busiest processes. Each one that's safe to stop has a button in the **Stop** column, with a confirmed **Stop** and, while a process shuts down, an explicit **Force kill**.
- Processes the desktop session depends on, such as Hyprland, `start-hyprland`, the shell, `hyprlock` and the GNOME keyring, can't be stopped from the panel.
- With a graphics card, the GPU temperature is the card's, including NVIDIA cards on NVIDIA's own driver (read with `nvidia-smi`), rather than the graphics built into the CPU. A powered-down card shows as **Asleep** and is never woken up to be read.
- Everything is read locally from `/proc`, `/sys`, `top` and `nvidia-smi`. No network access.

After installing or updating, restart the shell (`omarchy restart shell`) so it loads the new panel. Until then the shell keeps the panel it already had loaded, and the GPU temperature doesn't appear.
