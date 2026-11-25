import { firstVisualLod, namedSelectionsOf, lodKind } from "./lod";
import { templateMeta } from "./templates";
import type { AddonFile, ForgeOptions, P3dModel } from "./types";
import { writeP3d } from "./write";

const WEAPON_BONES = [
  "magazine",
  "bolt",
  "trigger",
  "zasleh",
  "safety",
  "stock",
  "boltcatch",
  "magrelease",
  "frontsight",
  "frontsight_rot",
  "rearsight",
  "rearsight_rot",
  "peepsight",
  "muzzlebrake",
  "gasblock",
  "gas",
  "fg",
  "ForeSight",
  "BackSight",
];

export function generateAddonFiles(model: P3dModel, options: ForgeOptions): AddonFile[] {
  const p3dName = p3dFileName(model.filename);
  const pbo = options.prefix || "forge";
  const bytes = writeP3d({ ...model, filename: p3dName });
  return [
    { path: `${pbo}/$PBOPREFIX$`, text: pbo },
    { path: `${pbo}/config.cpp`, text: generateConfigCpp(model, options) },
    { path: `${pbo}/model.cfg`, text: generateModelCfg(model, options) },
    { path: `${pbo}/${p3dName}`, bytes },
    { path: `${pbo}/README.txt`, text: generateReadme(model, options) },
  ];
}

export function generateModelCfg(model: P3dModel, options: ForgeOptions) {
  const vis = firstVisualLod(model.lods);
  const names = new Set((vis ? namedSelectionsOf(vis) : []).map((s) => s.name));
  const allNames = new Set(model.lods.flatMap((l) => namedSelectionsOf(l).map((s) => s.name)));
  const skel = `${options.className}_skeleton`;
  const meta = templateMeta(options.template);

  if (meta.family === "vehicle") return vehicleModelCfg(model, options, names, allNames, skel);
  if (meta.family === "static" || meta.family === "magazine") {
    return staticModelCfg(options, names, skel);
  }
  return weaponModelCfg(options, names, skel);
}

function weaponModelCfg(options: ForgeOptions, names: Set<string>, skel: string) {
  const bones = [...names].filter((n) => WEAPON_BONES.some((b) => b.toLowerCase() === n.toLowerCase()));
  const camo = [...names].filter((n) => /^camo/i.test(n) || n.toLowerCase() === "fg");
  const sections = unique(["zasleh", ...camo, ...bones.filter((b) => /sight|zasleh|magazine|bolt/i.test(b))]);
  const boneLines = (bones.length ? bones : ["zasleh"]).map((b) => `\t\t\t"${b}", ""`).join(",\n");

  const anims: string[] = [];
  if (hasName(names, "zasleh")) {
    anims.push(indentAnim(`class MuzzleFlashROT
{
	type = "rotationX";
	source = "ammoRandom";
	sourceAddress = "loop";
	selection = "zasleh";
	axis = "";
	centerFirstVertex = 1;
	minValue = 0;
	maxValue = 4;
	angle0 = "rad 0";
	angle1 = "rad 360";
};`));
  }
  if (hasName(names, "magazine")) {
    anims.push(indentAnim(`class magazine_hide
{
	type = "hide";
	source = "reloadMagazine";
	selection = "magazine";
	minValue = 0;
	maxValue = 1;
	hideValue = 0.22;
	unhideValue = 0.55;
};
class magazine_reload_move
{
	type = "translation";
	source = "reloadMagazine";
	selection = "magazine";
	axis = "magazine_axis";
	memory = 1;
	minValue = 0.145;
	maxValue = 0.17;
	offset0 = 0;
	offset1 = 0.5;
};`));
  }
  if (hasName(names, "bolt")) {
    anims.push(indentAnim(`class bolt_fire_begin
{
	type = "translation";
	source = "reload";
	selection = "bolt";
	axis = "bolt_axis";
	memory = 1;
	minValue = 0;
	maxValue = 0.5;
	offset0 = 0;
	offset1 = 0.3;
};
class bolt_fire_end: bolt_fire_begin
{
	minValue = 0.5;
	maxValue = 1;
	offset0 = 0;
	offset1 = -0.3;
};
class bolt_reload_move
{
	type = "translation";
	source = "reloadMagazine";
	selection = "bolt";
	axis = "bolt_axis";
	memory = 1;
	minValue = 0.1;
	maxValue = 0.15;
	offset0 = 0;
	offset1 = 0.3;
};
class bolt_reload_move_back: bolt_reload_move
{
	minValue = 0.83;
	maxValue = 0.87;
	offset0 = 0;
	offset1 = -0.3;
};
class bolt_empty
{
	type = "translation";
	source = "isEmpty";
	selection = "bolt";
	axis = "bolt_axis";
	memory = 1;
	minValue = 0;
	maxValue = 1;
	offset0 = 0;
	offset1 = 0.3;
};`));
  }
  if (hasName(names, "trigger")) {
    anims.push(indentAnim(`class trigger
{
	type = "rotation";
	source = "reload";
	selection = "trigger";
	axis = "trigger_axis";
	memory = 1;
	minValue = 0;
	maxValue = 1;
	angle0 = "rad 0";
	angle1 = "rad -15";
};`));
  }
  if (hasName(names, "safety")) {
    anims.push(indentAnim(`class safety
{
	type = "rotation";
	source = "weaponMode";
	selection = "safety";
	axis = "safety_axis";
	memory = 1;
	minValue = 0;
	maxValue = 1;
	angle0 = "rad 0";
	angle1 = "rad 45";
};`));
  }
  const rear = pick(names, ["rearsight_rot", "rearsight", "BackSight"]);
  if (rear) {
    anims.push(indentAnim(`class BackSight_optic
{
	type = "rotation";
	source = "hasOptics";
	selection = "${rear}";
	axis = "rearsight_axis";
	memory = 1;
	minValue = 0;
	maxValue = 1;
	angle0 = "rad 0";
	angle1 = "rad 90";
};`));
  }
  const front = pick(names, ["frontsight_rot", "frontsight", "ForeSight"]);
  if (front) {
    anims.push(indentAnim(`class ForeSight_optic
{
	type = "rotation";
	source = "hasOptics";
	selection = "${front}";
	axis = "frontsight_axis";
	memory = 1;
	minValue = 0;
	maxValue = 1;
	angle0 = "rad 0";
	angle1 = "rad -90";
};`));
  }
  if (hasName(names, "stock")) {
    anims.push(indentAnim(`class stock_fold
{
	type = "rotation";
	source = "hasBipod";
	selection = "stock";
	axis = "stock_axis";
	memory = 1;
	minValue = 0;
	maxValue = 1;
	angle0 = "rad 0";
	angle1 = "rad 0";
};`));
  }

  return `class CfgSkeletons
{
	class Default
	{
		isDiscrete = 1;
		skeletonInherit = "";
		skeletonBones[] = {};
	};
	class ${skel}: Default
	{
		skeletonInherit = "";
		skeletonBones[] =
		{
${boneLines}
		};
	};
};

class CfgModels
{
	class Default
	{
		sectionsInherit = "";
		sections[] = {};
		skeletonName = "";
	};
	class ${options.className}: Default
	{
		skeletonName = "${skel}";
		sections[] =
		{
${sections.map((s) => `\t\t\t"${s}"`).join(",\n") || '\t\t\t"camo"'}
		};
		class Animations
		{
${anims.join("\n") || "\t\t\t// no animated selections detected — bones still registered"}
		};
	};
};
`;
}

function vehicleModelCfg(
  model: P3dModel,
  options: ForgeOptions,
  names: Set<string>,
  allNames: Set<string>,
  skel: string,
) {
  const wheelish = [...names, ...allNames].filter((n) => /wheel|kolo|pravy|levy|damper/i.test(n));
  const bones = unique([...wheelish, "volant", "zasleh"]);
  const sections = unique([...[...names].filter((n) => /^camo/i.test(n)), "zasleh", "clan", "clan_sign"]);
  return `class CfgSkeletons
{
	class Default
	{
		isDiscrete = 1;
		skeletonInherit = "";
		skeletonBones[] = {};
	};
	class ${skel}: Default
	{
		skeletonBones[] =
		{
${bones.map((b) => `\t\t\t"${b}", ""`).join(",\n") || '\t\t\t"volant", ""'}
		};
	};
};

class CfgModels
{
	class Default
	{
		sectionsInherit = "";
		sections[] = {};
		skeletonName = "";
	};
	class ${options.className}: Default
	{
		skeletonName = "${skel}";
		sections[] =
		{
${sections.map((s) => `\t\t\t"${s}"`).join(",\n")}
		};
		class Animations
		{
			class wheel_1_1
			{
				type = "rotationX";
				source = "wheel";
				selection = "${wheelish[0] || "wheel_1_1"}";
				axis = "";
				sourceAddress = "loop";
				minValue = 0;
				maxValue = 1;
				angle0 = "rad 0";
				angle1 = "rad -360";
			};
		};
	};
};
`;
}

function staticModelCfg(options: ForgeOptions, names: Set<string>, skel: string) {
  const camo = [...names].filter((n) => /^camo/i.test(n));
  const sections = camo.length ? camo : ["camo"];
  return `class CfgSkeletons
{
	class Default
	{
		isDiscrete = 1;
		skeletonInherit = "";
		skeletonBones[] = {};
	};
	class ${skel}: Default
	{
		skeletonBones[] = {};
	};
};

class CfgModels
{
	class Default
	{
		sectionsInherit = "";
		sections[] = {};
		skeletonName = "";
	};
	class ${options.className}: Default
	{
		skeletonName = "${skel}";
		sections[] =
		{
${sections.map((s) => `\t\t\t"${s}"`).join(",\n")}
		};
		class Animations {};
	};
};
`;
}

export function generateConfigCpp(model: P3dModel, options: ForgeOptions) {
  switch (options.template) {
    case "pistol":
      return weaponConfig(model, options, "pistol");
    case "launcher":
      return weaponConfig(model, options, "launcher");
    case "magazine":
      return magazineConfig(model, options);
    case "optic":
      return opticConfig(model, options);
    case "muzzle":
      return muzzleConfig(model, options);
    case "vehicle":
      return vehicleConfig(model, options);
    case "static":
      return staticConfig(model, options);
    default:
      return weaponConfig(model, options, "rifle");
  }
}

function weaponConfig(model: P3dModel, options: ForgeOptions, kind: "rifle" | "pistol" | "launcher") {
  const vis = firstVisualLod(model.lods);
  const names = new Set((vis ? namedSelectionsOf(vis) : []).map((s) => s.name));
  const all = model.lods.flatMap((l) => namedSelectionsOf(l).map((s) => s.name));
  const blob = all.join("\n").toLowerCase();
  const p3dName = p3dFileName(model.filename);
  const modelPath = `\\${options.prefix}\\${p3dName}`;
  const mag = options.magazineName || `${options.className}_mag`;
  const ammo = options.ammoName || `${options.className}_ammo`;
  const camo = [...names].filter((n) => /^camo/i.test(n));
  const hasMagProxy = blob.includes("magazineslot");
  const hasMuzzle = blob.includes("weapon_slots\\muzzle") || blob.includes("weapon_slots/muzzle");
  const hasTop = blob.includes("weapon_slots\\top") || blob.includes("weapon_slots/top");
  const hasSide = blob.includes("weapon_slots\\side") || blob.includes("weapon_slots/side");
  const hasUnder = blob.includes("underbarrel");

  const base =
    kind === "pistol" ? "Pistol_Base_F" : kind === "launcher" ? "Launcher_Base_F" : "Rifle_Base_F";
  const addons =
    kind === "pistol"
      ? `"A3_Weapons_F", "A3_Weapons_F_Pistols"`
      : kind === "launcher"
        ? `"A3_Weapons_F", "A3_Weapons_F_Launchers"`
        : `"A3_Weapons_F", "A3_Data_F"`;

  const slots: string[] = [];
  if (kind !== "launcher" && hasMuzzle) {
    slots.push(`			class MuzzleSlot: SlotInfo
			{
				linkProxy = "\\A3\\data_f\\proxies\\weapon_slots\\MUZZLE";
				displayName = "$STR_A3_Muzzle";
				compatibleItems[] = {};
			};`);
  }
  if (hasTop) slots.push(`			class CowsSlot: CowsSlot {};`);
  if (hasSide) slots.push(`			class PointerSlot: PointerSlot {};`);
  if (hasUnder) slots.push(`			class UnderBarrelSlot: UnderBarrelSlot {};`);

  const hidden =
    camo.length > 0
      ? `		hiddenSelections[] = {${camo.map((c) => `"${c}"`).join(", ")}};
		hiddenSelectionsTextures[] = {};`
      : "";

  const modes =
    kind === "pistol"
      ? pistolModes()
      : kind === "launcher"
        ? launcherModes()
        : rifleModes();

  const magClass = kind === "launcher" ? rocketMagazine(options, mag, ammo, modelPath) : rifleMagazine(options, mag, ammo);
  const ammoClass = kind === "launcher" ? rocketAmmo(options, ammo) : rifleAmmo(options, ammo);

  const extra =
    kind === "launcher"
      ? `		weaponLockSystem = 0;
		cmImmunity = 0.4;
		canLock = 0;
		magazineReloadTime = 12;`
      : `		recoil = "${kind === "pistol" ? "recoil_pistol_light" : "recoil_mx"}";
		discreteDistance[] = {${kind === "pistol" ? "50, 100, 150" : "100, 200, 300, 400, 500"}};
		discreteDistanceInitIndex = 0;
		distanceZoomMin = ${kind === "pistol" ? 50 : 300};
		distanceZoomMax = ${kind === "pistol" ? 50 : 300};`;

  return `class CfgPatches
{
	class ${options.prefix}_${options.className}
	{
		units[] = {};
		weapons[] = {"${options.className}"};
		magazines[] = {"${mag}"};
		ammo[] = {"${ammo}"};
		requiredVersion = 0.1;
		requiredAddons[] = {${addons}};
		author = "${esc(options.author || "Config Forge")}";
	};
};

class Mode_SemiAuto;
class Mode_FullAuto;
class SlotInfo;
class CowsSlot;
class PointerSlot;
class UnderBarrelSlot;
class CfgMagazineWells;

class CfgAmmo
{
${ammoClass}
};

class CfgMagazines
{
${magClass}
};

class CfgWeapons
{
	class ${base};
	class ${options.className}: ${base}
	{
		scope = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || options.className)}";
		model = "${modelPath}";
		picture = "";
		UiPicture = "\\A3\\weapons_f\\data\\UI\\icon_regular_CA.paa";
		handAnim[] = {"OFP2_ManSkeleton", "${kind === "pistol" ? "\\A3\\Weapons_F\\Pistols\\P07\\data\\Anim\\P07.rtm" : kind === "launcher" ? "\\A3\\Weapons_F\\Launchers\\NLAW\\Data\\Anim\\nlaw.rtm" : "\\A3\\Weapons_F\\Rifles\\MX\\data\\Anim\\MX.rtm"}"};
		reloadAction = "${kind === "pistol" ? "GestureReloadPistol" : kind === "launcher" ? "ReloadRPG" : "GestureReloadMX"}";
		magazines[] = {"${mag}"};
		magazineWell[] = {};
		magazineReloadSwitchPhase = 0.4;
${hasMagProxy ? "		modelMagazineIsProxy = 1;\n" : ""}\
		changeFiremodeSound[] = {"A3\\Sounds_F\\arsenal\\weapons\\Rifles\\MX\\firemode_Mx", 0.177828, 1, 5};
		drySound[] = {"A3\\Sounds_F\\arsenal\\weapons\\Rifles\\MX\\dry_Mx", 0.562341, 1, 10};
		reloadMagazineSound[] = {"A3\\Sounds_F\\arsenal\\weapons\\Rifles\\MX\\reload_Mx", 1, 1, 10};
		inertia = ${kind === "pistol" ? 0.2 : kind === "launcher" ? 0.9 : 0.5};
		dexterity = ${kind === "pistol" ? 1.8 : 1.5};
		initSpeed = -1;
		maxZeroing = ${kind === "pistol" ? 200 : kind === "launcher" ? 600 : 800};
		cameraDir = "eye_look";
		memoryPointCamera = "eye";
		selectionFireAnim = "zasleh";
${extra}
${hidden}
		class WeaponSlotsInfo
		{
			mass = ${Math.round(options.massKg * 22)};
			allowedSlots[] = {${kind === "pistol" ? "801, 701, 901" : "901"}};
${slots.join("\n")}
		};
${modes}
	};
};
`;
}

function rifleAmmo(options: ForgeOptions, ammo: string) {
  return `	class BulletBase;
	class ${ammo}: BulletBase
	{
		hit = 9;
		indirectHit = 0;
		indirectHitRange = 0;
		cartridge = "FxCartridge_65";
		visibleFire = 5;
		audibleFire = 8;
		cost = 1;
		airFriction = -0.0009;
		caliber = 0.8;
		typicalSpeed = 800;
	};`;
}

function rocketAmmo(options: ForgeOptions, ammo: string) {
  return `	class RocketBase;
	class ${ammo}: RocketBase
	{
		hit = 150;
		indirectHit = 20;
		indirectHitRange = 4;
		explosive = 0.8;
		cost = 500;
		maxSpeed = 200;
		initTime = 0.1;
		thrustTime = 0.4;
		thrust = 800;
		fuseDistance = 15;
		airFriction = 0.01;
		sideAirFriction = 0.1;
		timeToLive = 10;
		whistleDist = 30;
	};`;
}

function rifleMagazine(options: ForgeOptions, mag: string, ammo: string) {
  return `	class CA_Magazine;
	class ${mag}: CA_Magazine
	{
		scope = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || options.className)} Mag";
		count = 30;
		ammo = "${ammo}";
		initSpeed = 800;
		tracersEvery = 0;
		lastRoundsTracer = 3;
		mass = 10;
		picture = "\\A3\\Weapons_F\\Data\\UI\\M_30stanag_CA.paa";
		descriptionShort = "30-round magazine generated by Config Forge.";
	};`;
}

function rocketMagazine(options: ForgeOptions, mag: string, ammo: string, modelPath: string) {
  return `	class CA_LauncherMagazine;
	class ${mag}: CA_LauncherMagazine
	{
		scope = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || options.className)} Rocket";
		count = 1;
		ammo = "${ammo}";
		initSpeed = 40;
		mass = 40;
		modelSpecial = "${modelPath}";
		modelSpecialIsProxy = 1;
		picture = "\\A3\\Weapons_F\\launchers\\RPG32\\data\\UI\\icon_rocket_RPG32_CA.paa";
	};`;
}

function rifleModes() {
  return `		modes[] = {"Single", "FullAuto"};
		class Single: Mode_SemiAuto
		{
			reloadTime = 0.1;
			dispersion = 0.00087;
			sounds[] = {"StandardSound"};
			class StandardSound
			{
				soundSetShot[] = {"MX_Shot_SoundSet", "MX_Tail_SoundSet", "MX_InteriorTail_SoundSet"};
			};
		};
		class FullAuto: Mode_FullAuto
		{
			reloadTime = 0.08;
			dispersion = 0.00087;
			sounds[] = {"StandardSound"};
			class StandardSound
			{
				soundSetShot[] = {"MX_Shot_SoundSet", "MX_Tail_SoundSet", "MX_InteriorTail_SoundSet"};
			};
		};`;
}

function pistolModes() {
  return `		modes[] = {"Single"};
		class Single: Mode_SemiAuto
		{
			reloadTime = 0.13;
			dispersion = 0.003;
			sounds[] = {"StandardSound"};
			class StandardSound
			{
				soundSetShot[] = {"P07_Shot_SoundSet", "P07_Tail_SoundSet", "P07_InteriorTail_SoundSet"};
			};
		};`;
}

function launcherModes() {
  return `		modes[] = {"Single"};
		class Single: Mode_SemiAuto
		{
			reloadTime = 0.1;
			dispersion = 0.002;
			sounds[] = {"StandardSound"};
			class StandardSound
			{
				soundSetShot[] = {"Launcher_RPG32_Shot_SoundSet", "Launcher_RPG32_Tail_SoundSet"};
			};
		};`;
}

function magazineConfig(model: P3dModel, options: ForgeOptions) {
  const p3dName = p3dFileName(model.filename);
  const modelPath = `\\${options.prefix}\\${p3dName}`;
  const mag = options.className;
  const ammo = options.ammoName || `${options.className}_ammo`;
  return `class CfgPatches
{
	class ${options.prefix}_${mag}
	{
		units[] = {};
		weapons[] = {};
		magazines[] = {"${mag}"};
		ammo[] = {"${ammo}"};
		requiredVersion = 0.1;
		requiredAddons[] = {"A3_Weapons_F"};
		author = "${esc(options.author || "Config Forge")}";
	};
};

class CfgAmmo
{
	class BulletBase;
	class ${ammo}: BulletBase
	{
		hit = 9;
		indirectHit = 0;
		indirectHitRange = 0;
		cartridge = "FxCartridge_65";
		caliber = 0.8;
		typicalSpeed = 800;
		airFriction = -0.0009;
	};
};

class CfgMagazines
{
	class CA_Magazine;
	class ${mag}: CA_Magazine
	{
		scope = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || mag)}";
		model = "${modelPath}";
		picture = "\\A3\\Weapons_F\\Data\\UI\\M_30stanag_CA.paa";
		count = 30;
		ammo = "${ammo}";
		initSpeed = 800;
		mass = 10;
		tracersEvery = 0;
		lastRoundsTracer = 3;
		descriptionShort = "Magazine generated by Config Forge.";
	};
};
`;
}

function opticConfig(model: P3dModel, options: ForgeOptions) {
  const modelPath = `\\${options.prefix}\\${p3dFileName(model.filename)}`;
  return `class CfgPatches
{
	class ${options.prefix}_${options.className}
	{
		units[] = {};
		weapons[] = {"${options.className}"};
		requiredVersion = 0.1;
		requiredAddons[] = {"A3_Weapons_F", "A3_Weapons_F_Acc"};
		author = "${esc(options.author || "Config Forge")}";
	};
};

class CfgWeapons
{
	class ItemCore;
	class InventoryOpticsItem_Base_F;
	class ${options.className}: ItemCore
	{
		scope = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || options.className)}";
		picture = "\\A3\\Weapons_F\\Data\\UI\\gear_acco_ACOG_CA.paa";
		model = "${modelPath}";
		weaponInfoType = "RscWeaponZeroing";
		class ItemInfo: InventoryOpticsItem_Base_F
		{
			mass = ${Math.round(options.massKg * 22)};
			opticType = 1;
			optics = 1;
			modelOptics = "\\A3\\Weapons_f\\acc\\reticle_Hamr.p3d";
			class OpticsModes
			{
				class Iron
				{
					opticsID = 1;
					useModelOptics = 0;
					opticsPPEffects[] = {"OpticsCHAbera5", "OpticsBlur5"};
					opticsZoomMin = 0.125;
					opticsZoomMax = 0.125;
					opticsZoomInit = 0.125;
					memoryPointCamera = "eye";
					visionMode[] = {};
					distanceZoomMin = 200;
					distanceZoomMax = 200;
				};
				class Scope
				{
					opticsID = 2;
					useModelOptics = 1;
					opticsPPEffects[] = {"OpticsCHAbera5", "OpticsBlur5"};
					opticsZoomMin = 0.0625;
					opticsZoomMax = 0.125;
					opticsZoomInit = 0.125;
					memoryPointCamera = "opticView";
					visionMode[] = {"Normal", "NVG"};
					discretefov[] = {0.125, 0.0625};
					discreteInitIndex = 0;
					distanceZoomMin = 300;
					distanceZoomMax = 300;
				};
			};
		};
	};
};
`;
}

function muzzleConfig(model: P3dModel, options: ForgeOptions) {
  const modelPath = `\\${options.prefix}\\${p3dFileName(model.filename)}`;
  return `class CfgPatches
{
	class ${options.prefix}_${options.className}
	{
		units[] = {};
		weapons[] = {"${options.className}"};
		requiredVersion = 0.1;
		requiredAddons[] = {"A3_Weapons_F", "A3_Weapons_F_Acc"};
		author = "${esc(options.author || "Config Forge")}";
	};
};

class CfgWeapons
{
	class ItemCore;
	class InventoryMuzzleItem_Base_F;
	class ${options.className}: ItemCore
	{
		scope = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || options.className)}";
		picture = "\\A3\\weapons_F\\Data\\UI\\gear_acca_snds_lmg_CA.paa";
		model = "${modelPath}";
		class ItemInfo: InventoryMuzzleItem_Base_F
		{
			mass = ${Math.round(options.massKg * 22)};
			soundTypeIndex = 1;
			muzzleEnd = "zaslehPoint";
			alternativeFire = "Zasleh2";
			class MagazineCoef
			{
				initSpeed = 1.0;
			};
			class AmmoCoef
			{
				hit = 1;
				visibleFire = 0.3;
				audibleFire = 0.5;
				visibleFireTime = 0.5;
				audibleFireTime = 0.5;
				cost = 1;
				typicalSpeed = 1;
				airFriction = 1;
			};
			class MuzzleCoef
			{
				dispersionCoef = 1.0;
				artilleryDispersionCoef = 1.0;
				fireLightCoef = 0.1;
				recoilCoef = 1.0;
				recoilProneCoef = 1.0;
				minRangeCoef = 1.0;
				minRangeProbabCoef = 1.0;
				midRangeCoef = 1.0;
				midRangeProbabCoef = 1.0;
				maxRangeCoef = 1.0;
				maxRangeProbabCoef = 1.0;
			};
		};
	};
};
`;
}

function vehicleConfig(model: P3dModel, options: ForgeOptions) {
  const modelPath = `\\${options.prefix}\\${p3dFileName(model.filename)}`;
  return `class CfgPatches
{
	class ${options.prefix}_${options.className}
	{
		units[] = {"${options.className}"};
		weapons[] = {};
		requiredVersion = 0.1;
		requiredAddons[] = {"A3_Armor_F_Beta", "A3_Soft_F"};
		author = "${esc(options.author || "Config Forge")}";
	};
};

class CfgVehicles
{
	class Car_F;
	class ${options.className}: Car_F
	{
		scope = 2;
		scopeCurator = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || options.className)}";
		model = "${modelPath}";
		editorCategory = "EdCat_Vehicles";
		editorSubcategory = "EdSubcat_Cars";
		faction = "CIV_F";
		side = 3;
		crew = "C_man_1";
		typicalCargo[] = {"C_man_1"};
		transportSoldier = 3;
		fuelCapacity = 50;
		maxSpeed = 120;
		brakeDistance = 10;
		wheelCircumference = 2.2;
		memoryPointDriverOptics = "driverview";
		memoryPointsLeftDriverOut = "pos driver";
		memoryPointTaskMarker = "TaskMarker_1_pos";
		driverLeftHandAnimName = "drivewheel";
		driverRightHandAnimName = "drivewheel";
		hiddenSelections[] = {"camo"};
		hiddenSelectionsTextures[] = {};
		class VehicleTransport
		{
			class Cargo
			{
				parachuteClass = "B_Parachute_02_F";
				parachuteHeightLimit = 5;
				canBeTransported = 1;
			};
		};
	};
};
`;
}

function staticConfig(model: P3dModel, options: ForgeOptions) {
  const modelPath = `\\${options.prefix}\\${p3dFileName(model.filename)}`;
  return `class CfgPatches
{
	class ${options.prefix}_${options.className}
	{
		units[] = {"${options.className}"};
		weapons[] = {};
		requiredVersion = 0.1;
		requiredAddons[] = {"A3_Structures_F"};
		author = "${esc(options.author || "Config Forge")}";
	};
};

class CfgVehicles
{
	class ThingX;
	class ${options.className}: ThingX
	{
		scope = 2;
		scopeCurator = 2;
		author = "${esc(options.author || "Config Forge")}";
		displayName = "${esc(options.displayName || options.className)}";
		model = "${modelPath}";
		editorCategory = "EdCat_Furniture";
		editorSubcategory = "EdSubcat_Military";
		icon = "iconObject_1x1";
		vehicleClass = "Fortifications";
		destrType = "DestructNo";
		simulation = "thing";
		mapSize = 1;
		cost = 100;
		armor = 200;
		hiddenSelections[] = {"camo"};
		hiddenSelectionsTextures[] = {};
	};
};
`;
}

function generateReadme(model: P3dModel, options: ForgeOptions) {
  const meta = templateMeta(options.template);
  return `Config Forge addon pack
=======================

Template : ${meta.label}
Class    : ${options.className}
Prefix   : ${options.prefix}
P3D      : ${p3dFileName(model.filename)}  (${model.lods.length} LODs)

Install
-------
1. Copy the '${options.prefix}' folder onto your P: drive (or into a PBO tools source folder).
2. The CfgModels class is named '${options.className}' — it MUST match the P3D filename without extension.
3. Pack with Addon Builder / Mikero's pboProject / hemtt.
4. Load the resulting PBO as a local mod.

What was generated
------------------
- config.cpp   CfgPatches + the classes for this template
- model.cfg    skeleton, sections, animations detected from named selections
- $PBOPREFIX$  ${options.prefix}
- the forged unbinarized P3D (MLOD)

Still yours to finish
---------------------
- Point textures/materials at your PAA/RVMAT paths
- Tune mass, magazines, sounds, recoil
- Re-check Memory LOD in Object Builder (usti hlavne / eye especially)
- Binarize the P3D with binarize.exe / Addon Builder

Generated by Arma Config Forge.
`;
}

export function memoryPointsOf(model: P3dModel) {
  const mem = model.lods.find((l) => lodKind(l) === "memory");
  if (!mem) return [];
  return namedSelectionsOf(mem).map((sel) => {
    let x = 0,
      y = 0,
      z = 0,
      n = 0;
    const indices: number[] = [];
    for (let i = 0; i < sel.points.length; i++) {
      if (!sel.points[i]) continue;
      const p = mem.points[i];
      if (!p) continue;
      x += p.x;
      y += p.y;
      z += p.z;
      n++;
      indices.push(i);
    }
    return {
      name: sel.name,
      count: n,
      indices,
      x: n ? x / n : 0,
      y: n ? y / n : 0,
      z: n ? z / n : 0,
    };
  });
}

function p3dFileName(filename: string) {
  const base = filename.replace(/\\/g, "/").split("/").pop() ?? "model.p3d";
  return base.replace(/_mlod/i, "");
}

function hasName(names: Set<string>, want: string) {
  const w = want.toLowerCase();
  for (const n of names) if (n.toLowerCase() === w) return true;
  return false;
}

function pick(names: Set<string>, candidates: string[]) {
  for (const c of candidates) {
    for (const n of names) if (n.toLowerCase() === c.toLowerCase()) return n;
  }
  return null;
}

function unique(arr: string[]) {
  const s = new Set<string>();
  const out: string[] = [];
  for (const a of arr) {
    const k = a.toLowerCase();
    if (s.has(k) || !a) continue;
    s.add(k);
    out.push(a);
  }
  return out;
}

function esc(s: string) {
  return s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function indentAnim(src: string) {
  return src
    .trim()
    .split("\n")
    .map((l) => `\t\t${l}`)
    .join("\n");
}
