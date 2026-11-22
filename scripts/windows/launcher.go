package main

import (
	"bufio"
	"context"
	"embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"syscall"
	"time"
	"unsafe"
)

//go:embed dist
var bundle embed.FS

func main() {
	serveOnly := flag.Bool("sin-navegador", false, "inicia el servidor sin abrir el navegador")
	flag.Parse()
	if err := run(*serveOnly); err != nil {
		fmt.Fprintln(os.Stderr, "No se pudo abrir Impacto Móvil:", err)
		if !*serveOnly {
			fmt.Println("Pulsa Enter para cerrar.")
			bufio.NewReader(os.Stdin).ReadString('\n')
		}
		os.Exit(1)
	}
}

func run(serveOnly bool) error {
	files, err := fs.Sub(bundle, "dist")
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:52741")
	if err != nil {
		listener, err = net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			return err
		}
	}
	defer listener.Close()

	host := listener.Addr().String()
	url := "http://" + host + "/"
	site := http.FileServer(http.FS(files))
	server := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Host != host {
				http.Error(w, "Dirección local inválida", http.StatusBadRequest)
				return
			}
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				w.Header().Set("Allow", "GET, HEAD")
				http.Error(w, "Método no permitido", http.StatusMethodNotAllowed)
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Referrer-Policy", "no-referrer")
			site.ServeHTTP(w, r)
		}),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	stopped := make(chan error, 1)
	go func() { stopped <- server.Serve(listener) }()

	fmt.Println("Impacto Móvil")
	fmt.Println(url)
	if !serveOnly && openBrowser(url) != nil {
		fmt.Println("Abre la dirección anterior en tu navegador.")
	}
	fmt.Println("Deja esta ventana abierta mientras usas el sistema. Pulsa Enter para cerrar.")

	input := make(chan struct{})
	go func() {
		bufio.NewReader(os.Stdin).ReadString('\n')
		close(input)
	}()
	select {
	case err := <-stopped:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-input:
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return server.Shutdown(ctx)
	}
}

func openBrowser(url string) error {
	target, err := syscall.UTF16PtrFromString(url)
	if err != nil {
		return err
	}
	shell := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	result, _, _ := shell.Call(0, 0, uintptr(unsafe.Pointer(target)), 0, 0, 1)
	if result <= 32 {
		return fmt.Errorf("Windows no pudo abrir el navegador (%d)", result)
	}
	return nil
}
