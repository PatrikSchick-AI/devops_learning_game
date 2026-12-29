shader_type spatial;
render_mode cull_disabled;
// Křídlo dveří se otáčí: světlo bere z objemu jako postavy, opotřebení z vlastní masky jako nábytek.
#define OBJEM
#define OPOTREBENI
#include "res://svet/povrch.gdshaderinc"
