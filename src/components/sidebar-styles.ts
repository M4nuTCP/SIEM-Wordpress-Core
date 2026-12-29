// Estilo del sidebar, compartido por el panel real
// (AppSidebar) y la demo (DemoSidebarSIEM): blanco con línea fina a la derecha
// y el apartado activo marcado solo con el texto en azul, sin fondo ni borde.
// El foco de teclado se ve como un fondo gris suave, nunca como un aro azul.
// Los colores salen de los tokens --sidebar-*, que siguen al tema.

const ITEM_STATES =
  "rounded-md border-0 text-foreground/70 outline-none transition-colors duration-150 hover:bg-muted hover:text-foreground focus-visible:!ring-0 focus-visible:bg-muted data-[active=true]:!bg-transparent data-[active=true]:!text-primary";

/** Apartado del menú con el sidebar abierto. */
export const sidebarItem = `h-auto gap-2.5 overflow-visible px-2.5 py-2 text-sm ${ITEM_STATES}`;

/** Apartado del menú con el sidebar plegado (solo icono). */
export const sidebarItemCollapsed = `mx-auto flex h-9 w-9 items-center justify-center p-0 ${ITEM_STATES}`;

/** Dominio dentro de «Panel general». */
export const sidebarSubItem = `h-auto px-2 py-1.5 ${ITEM_STATES}`;

/** Icono de un apartado (los iconos propios traen margen interno). */
export const sidebarIcon = "-my-1 h-7 w-7 flex-shrink-0";

/** Padding lateral de cada grupo del menú. */
export const sidebarGroupPadding = (collapsed: boolean) => (collapsed ? "px-1.5" : "px-2");

/** Línea entre la navegación principal y «Panel general». */
export const sidebarSeparator = "mx-3 my-2 h-px bg-border";
