// Fichiers privés (PDF de programmes, ebooks, diplômes) servis après contrôle d'accès.
// Chemin distinct de /uploads : en production, Nginx sert /uploads directement depuis public/uploads
// sans passer par l'application, alors que /fichiers lui est transmis.
export { GET } from "../../uploads/[...path]/route";
