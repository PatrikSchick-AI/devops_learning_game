class_name Ladeni
extends CanvasLayer
## Závěrečné ladění obrazu. Vrstva 1: HUD musí mít vrstvu 2 nebo vyšší.


## Zapne nebo vypne celý efekt; vypnutý nestojí ani kopii obrazovky.
func zapni(ano: bool) -> void:
	visible = ano
