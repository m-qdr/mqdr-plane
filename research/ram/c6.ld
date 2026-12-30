ENTRY(_start)
MEMORY { localram (rwx) : ORIGIN = 0x40810000, LENGTH = 64K }
SECTIONS {
  .text : { KEEP(*(.text.entry)) *(.text*) *(.rodata*) *(.srodata*) } > localram
  .data : { *(.data*) *(.sdata*) } > localram
  .bss (NOLOAD) : { *(.bss*) *(.sbss*) *(COMMON) } > localram
  stack_top = ORIGIN(localram) + LENGTH(localram);
  ASSERT(. <= stack_top - 4096, "less than 4 KiB for stack")
}
