/**
 * Editing instructions per garment category. Pure functions, no I/O.
 *
 * TRY_ON_PROMPT is the original M1b shirt instruction and must stay
 * byte-for-byte identical: a request without the studio fields has to produce
 * exactly the provider call it always did.
 */

/** The editing instruction (PRD §6), referring to input_image_0 and input_image_1. */
const TRY_ON_PROMPT = [
  "Use image 0 as the person and the scene.",
  "Replace only the top the person is wearing with the shirt shown in image 1.",
  "Match the shirt's color, print, pattern, neckline, collar, sleeves, visible logo and construction exactly.",
  "Preserve the person's face, identity, skin, body proportions, hair, hands, pose, other clothing, lighting and background.",
  "Use natural fabric folds and realistic fit.",
  "Do not include hangers, hands holding the shirt, labels or the background of image 1.",
  "Return one photorealistic photo.",
].join(" ");

const PRESERVE_PERSON =
  "Preserve the person's face, identity, skin, body proportions, hair, hands, pose, lighting and background.";
const NO_PROPS = "Do not include hangers, hands holding the garment, labels or the background of the reference images.";
const FINISH = "Use natural fabric folds and realistic fit. Return one photorealistic photo.";

const OCCASIONS = ["office", "wedding", "casual", "traditional", "party"];

function occasionSentence(occasion) {
  if (!occasion) return "";
  return `Keep the styling suited to a ${occasion} occasion, without changing the background.`;
}

/**
 * @param {object} p
 * @param {string} p.category
 * @param {(role: string) => number | undefined} p.idx  image index of a role (0 is the person)
 * @param {object} p.options  normalized options
 * @param {string[]} p.roles  roles actually sent to the provider (after any drop)
 */
function buildPrompt({ category, idx, options = {}, roles = [] }) {
  const has = (r) => idx(r) !== undefined;
  const occ = occasionSentence(options.occasion);
  const withOcc = (text) => (occ ? `${text} ${occ}` : text);

  switch (category) {
    case "shirt":
      return withOcc(TRY_ON_PROMPT);

    case "tshirt":
      return withOcc(
        [
          "Use image 0 as the person and the scene.",
          "Replace only the top the person is wearing with the t-shirt shown in image 1.",
          "Match the t-shirt's color, graphic, print, neckline, sleeves, visible logo and construction exactly.",
          PRESERVE_PERSON.replace("pose,", "pose, other clothing,"),
          "Use natural fabric folds and realistic fit.",
          "Do not include hangers, hands holding the t-shirt, labels or the background of image 1.",
          "Return one photorealistic photo.",
        ].join(" "),
      );

    case "trousers":
      return withOcc(
        [
          "Use image 0 as the person and the scene.",
          "Replace only the trousers or other lower-body garment the person is wearing with the trousers shown in image 1.",
          "Match the trousers' color, fabric, pattern, waistband, pockets, leg shape, length and construction exactly.",
          "Preserve the person's face, identity, skin, body proportions, hair, hands, pose, top, footwear, lighting and background.",
          "Use natural fabric folds and realistic fit.",
          NO_PROPS,
          "Return one photorealistic photo.",
        ].join(" "),
      );

    case "jacket":
      return withOcc(
        [
          "Use image 0 as the person and the scene.",
          "Put the jacket shown in image 1 on the person over their existing top, replacing any jacket they already wear.",
          "Match the jacket's color, fabric, pattern, collar, lapels, closure, pockets, sleeves, length and visible logo exactly.",
          PRESERVE_PERSON,
          FINISH,
          NO_PROPS,
        ].join(" "),
      );

    case "kurta": {
      const parts = [
        "Use image 0 as the person and the scene.",
        "Replace the person's upper-body garment with the kurta shown in image 1.",
        "Match the kurta's color, print, embroidery, neckline, sleeves, length, slits and hem exactly.",
      ];
      if (has("bottom")) {
        parts.push(`Replace the person's lower-body garment with the bottom shown in image ${idx("bottom")}, matching its color, fabric and cut.`);
      } else {
        parts.push("Keep the person's lower-body garment unless the kurta's length covers it.");
      }
      parts.push(PRESERVE_PERSON, FINISH, NO_PROPS);
      return withOcc(parts.join(" "));
    }

    case "sherwani": {
      const parts = [
        "Use image 0 as the person and the scene.",
        "Dress the person in the sherwani shown in image 1, replacing their upper-body clothing.",
        "Match the sherwani's color, fabric, embroidery, buttons, collar, sleeves, length and hem exactly.",
      ];
      if (has("bottom")) {
        parts.push(`Dress the person's lower body in the bottom shown in image ${idx("bottom")}, matching its color, fabric and cut.`);
      } else {
        parts.push("Keep the person's lower-body garment.");
      }
      parts.push(PRESERVE_PERSON, FINISH, NO_PROPS);
      return withOcc(parts.join(" "));
    }

    case "full_outfit":
      return withOcc(
        [
          "Use image 0 as the person and the scene.",
          `Dress the person in the top shown in image ${idx("garment")} and the bottom shown in image ${idx("bottom")}, replacing their current top and bottom.`,
          "Match each garment's color, print, pattern, neckline, sleeves, waistband, leg shape, length and construction exactly.",
          PRESERVE_PERSON.replace("pose,", "pose, footwear,"),
          FINISH,
          NO_PROPS,
        ].join(" "),
      );

    case "saree": {
      const names = { garment: "body fabric", border: "border", pallu: "pallu (the decorated end draped over the shoulder)", blouse: "blouse" };
      const listed = ["garment", "border", "pallu", "blouse"]
        .filter(has)
        .map((r) => `image ${idx(r)} is the saree's ${names[r]}`);
      const parts = [
        "Use image 0 as the person and the scene.",
        `Drape the person in a saree built from these references: ${listed.join("; ")}.`,
        "Reproduce the saree's fabric, color, weave, border design and pallu design faithfully in a traditional drape.",
      ];
      parts.push(
        has("blouse") ? "Use the referenced blouse." : "Use a plain blouse that matches the saree, since no blouse reference was given.",
      );
      parts.push(PRESERVE_PERSON, FINISH, NO_PROPS);
      return withOcc(parts.join(" "));
    }

    case "lehenga": {
      const parts = [
        "Use image 0 as the person and the scene.",
        "Dress the person in the lehenga shown in image 1 (skirt and, if visible, choli).",
        "Match the lehenga's color, embroidery, print, flare, border and hem exactly.",
      ];
      if (has("blouse")) parts.push(`Use the blouse shown in image ${idx("blouse")}.`);
      if (has("dupatta")) parts.push(`Drape the dupatta shown in image ${idx("dupatta")}.`);
      parts.push(PRESERVE_PERSON, FINISH, NO_PROPS);
      return withOcc(parts.join(" "));
    }

    case "salwar": {
      const parts = [
        "Use image 0 as the person and the scene.",
        "Dress the person in the salwar kameez described by these references: image 1 is the kameez (top)",
      ];
      parts[1] += has("bottom") ? `; image ${idx("bottom")} is the salwar (bottom).` : ".";
      if (has("dupatta")) parts.push(`Drape the dupatta shown in image ${idx("dupatta")}.`);
      parts.push("Match each garment's color, print, embroidery, neckline, sleeves, length and cut exactly.");
      parts.push(PRESERVE_PERSON, FINISH, NO_PROPS);
      return withOcc(parts.join(" "));
    }

    case "color_variation":
      return withOcc(
        [
          "Use image 0 as the person and the scene.",
          "Image 1 shows the garment to use.",
          `Show that same garment on the person, changed to the color ${options.targetColor}.`,
          "Change only the color. Keep the garment's design, print layout, texture, shape, fit and construction unchanged.",
          PRESERVE_PERSON.replace("pose,", "pose, other clothing,"),
          "Use natural fabric folds and realistic fit.",
          "Return one photorealistic photo.",
        ].join(" "),
      );

    case "text_to_wear":
      return withOcc(
        [
          "Use image 0 as the person and the scene.",
          `Dress the person in an imagined outfit described as: ${options.description}.`,
          "This is a concept visualization of an invented garment, not a real product.",
          PRESERVE_PERSON.replace("pose,", "pose, footwear,"),
          FINISH,
        ].join(" "),
      );

    default:
      throw new Error(`No prompt for category ${category}`);
  }
}

module.exports = { TRY_ON_PROMPT, OCCASIONS, buildPrompt };
