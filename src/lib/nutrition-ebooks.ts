export type NutritionEbookMetadata = {
  fileName: string;
  title: string;
  description: string;
  eyebrow?: string;
  order: number;
};

// Modifie cette liste pour renommer les ebooks, changer leur description
// ou contrôler leur ordre d'affichage dans la bibliothèque.
export const NUTRITION_EBOOK_METADATA: NutritionEbookMetadata[] = [
  {
    fileName: "1777918070978-385d28a9-f57b-496d-8656-a5ba743b36da.pdf",
    title: "Ebook nutrition 1",
    description: "Remplace ce texte par la vraie description de ton ebook.",
    eyebrow: "Nutrition",
    order: 1,
  },
  {
    fileName: "1777920026132-793f9b5c-208a-49c6-bbfd-6e8f89f9abc6.pdf",
    title: "Ebook nutrition 2",
    description: "Remplace ce texte par la vraie description de ton ebook.",
    eyebrow: "Nutrition",
    order: 2,
  },
  {
    fileName: "1777977853336-09ea7896-b420-43da-8c62-a44ebaeed9f3.pdf",
    title: "Ebook nutrition 3",
    description: "Remplace ce texte par la vraie description de ton ebook.",
    eyebrow: "Nutrition",
    order: 3,
  },
  {
    fileName: "1778172658912-2dfada27-cb6e-415a-bed4-c62f79beeedb.pdf",
    title: "Ebook nutrition 4",
    description: "Remplace ce texte par la vraie description de ton ebook.",
    eyebrow: "Nutrition",
    order: 4,
  },
];
