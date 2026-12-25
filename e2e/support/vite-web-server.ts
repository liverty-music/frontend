/**
 * Playwright's `webServer` for a command that ends in a Vite server.
 *
 * It waits for the line Vite prints once it listens. `port` and `url` make
 * Playwright first connect to the port to see whether it is taken, with no
 * time limit, and under WSL's mirrored networking a connection to a closed
 * port of 127.0.0.1 gets no answer: the run hung before it started a server.
 *
 * A run therefore always starts its own server and never tests one it finds.
 * The command needs a fixed port with `--strictPort`, so that Vite exits when
 * the port is taken.
 */
export function viteWebServer(command: string, timeout = 60_000) {
	return { command, timeout, wait: { stdout: /Local.*http/ } }
}
