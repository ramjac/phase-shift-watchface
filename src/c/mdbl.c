#include <pebble.h>

int main(void) {
  Window *w = window_create();
  window_stack_push(w, true);

  moddable_createMachine(NULL);

  /* Enter the Pebble event loop so the app remains running while
     the Moddable JS engine and watch UI are active. Destroy the
     window and return on exit. */
  app_event_loop();

  window_destroy(w);
  return 0;
}
