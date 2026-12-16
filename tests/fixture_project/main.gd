extends Node2D

func hello(who: String = "world") -> String:
	return "hello " + who

func _ready() -> void:
	print("FIXTURE_READY")
