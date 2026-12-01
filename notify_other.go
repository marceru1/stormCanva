//go:build !windows && !darwin

package main

// notifyCapture apenas registra no log fora de Windows/macOS.
func notifyCapture(body string) {
	logStart("captura: %s", body)
}
