.section .text.entry,"ax"
.global _start
_start:
    csrci mstatus, 8
    la sp, stack_top
    call probe
1:  j 1b
