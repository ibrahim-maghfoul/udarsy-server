/**
 * Updates all blog posts in the database with the canonical long-form content.
 * Run: node scripts/update-blog-posts.mjs
 */

const BASE = 'http://localhost:5000/api';
const KEY  = '14fddee9cedc19bae61adb85a902cf67361f1bcf48843fd4ac4755db6d58638f';
const H    = { 'Content-Type': 'application/json', 'X-App-Key': KEY };

// ─── Canonical post data ───────────────────────────────────────────────────────
const posts = [
  {
    slug: 'qu-est-ce-que-udarsy',
    readTime: '9 min',
    blocks: [
      { type: 'p', text: "Udarsy est une plateforme éducative numérique conçue spécialement pour les élèves marocains, du collège jusqu'au baccalauréat. Notre mission est simple : rendre l'éducation de qualité accessible à tous, partout au Maroc, gratuitement. Que vous soyez en 3ème collège à Marrakech ou en 2ème Bac scientifique à Oujda, vous méritez les mêmes ressources pédagogiques." },
      { type: 'h2', text: 'Pourquoi Udarsy a été créé ?' },
      { type: 'p', text: "Le système éducatif marocain forme chaque année des centaines de milliers d'élèves. Pourtant, l'accès à des ressources pédagogiques de qualité reste profondément inégal selon les régions et les milieux socio-économiques. Un lycéen dans une grande ville dispose de librairies, de centres de soutien scolaire et de cours particuliers. Un élève en zone rurale, lui, doit souvent se débrouiller seul avec les seules ressources de sa classe. Udarsy est né pour combler ce fossé structurel. Nous avons rassemblé des enseignants passionnés, des créateurs de contenu et des ingénieurs pour bâtir une bibliothèque pédagogique complète, alignée sur le programme officiel du Ministère de l'Éducation Nationale marocain." },
      { type: 'h2', text: 'Explorer le programme officiel, matière par matière' },
      { type: 'p', parts: [
        { text: "La fonctionnalité centrale d'Udarsy est la navigation dans le curriculum marocain. Depuis la " },
        { text: "page Explorer", href: '/explore' },
        { text: ", vous sélectionnez votre niveau scolaire (collège ou lycée), votre filière, puis votre matière. Vous accédez aussitôt à toutes les leçons disponibles : cours PDF complets, vidéos explicatives, exercices corrigés pas à pas, et examens nationaux des années précédentes avec leurs corrections détaillées. Vous pouvez aussi " },
        { text: "parcourir l'ensemble des cours par filière", href: '/courses' },
        { text: " pour avoir une vue d'ensemble de tout le contenu disponible sur la plateforme." },
      ]},
      { type: 'h2', text: 'Étudier hors ligne grâce aux téléchargements' },
      { type: 'p', parts: [
        { text: "L'accès à internet n'est pas toujours garanti. Udarsy vous permet de télécharger vos cours en PDF pour les consulter hors ligne, dans le transport, en zone rurale, ou la veille d'un examen sans connexion fiable. Le " },
        { text: "hub de téléchargements", href: '/download' },
        { text: " centralise toutes les ressources disponibles et archive vos téléchargements passés. Le plan gratuit inclut 10 téléchargements par mois, le plan Pro 100, et le plan Premium des téléchargements illimités. Pour comparer les offres, consultez la " },
        { text: "page Tarifs", href: '/pricing' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Réviser en groupe grâce aux salles de chat' },
      { type: 'p', parts: [
        { text: "Étudier seul peut être épuisant. Udarsy intègre un système de " },
        { text: "salles de chat en temps réel", href: '/profile/chat' },
        { text: " organisées par niveau et par filière. Vous rejoignez instantanément des camarades du même cursus pour poser vos questions, partager vos méthodes et vous motiver mutuellement. Les enseignants vérifiés peuvent également créer des salles de classe privées. Consultez l'" },
        { text: "annuaire des enseignants", href: '/teacher' },
        { text: " pour trouver un professeur dans votre matière." },
      ]},
      { type: 'h2', text: 'Les actualités éducatives marocaines' },
      { type: 'p', parts: [
        { text: "Udarsy ne se limite pas aux cours. La section " },
        { text: "Actualités", href: '/news' },
        { text: " regroupe les informations les plus importantes : dates d'inscription aux examens, résultats du Brevet et du BAC, annonces du Ministère de l'Éducation, concours et bourses. Vous pouvez sauvegarder vos articles préférés dans vos " },
        { text: "actualités favorites", href: '/favorites/news' },
        { text: " pour les retrouver facilement." },
      ]},
      { type: 'h2', text: 'La communauté de contributeurs' },
      { type: 'p', parts: [
        { text: "Udarsy est aussi une plateforme participative. Le " },
        { text: "Hub de contributions", href: '/contributions' },
        { text: " permet à chaque élève de partager ses fiches de révision, exercices ou liens utiles. Les meilleurs contributeurs grimpent dans le " },
        { text: "classement général", href: '/rankings' },
        { text: " et reçoivent des badges de reconnaissance." },
      ]},
      { type: 'h2', text: 'Le calendrier scolaire intégré' },
      { type: 'p', parts: [
        { text: "La " },
        { text: "page Calendrier", href: '/calendar' },
        { text: " affiche automatiquement les événements scolaires nationaux marocains : rentrée, vacances, dates des examens du Brevet et du BAC. Vous pouvez y ajouter vos propres événements personnels et créer des todos pour rester organisé tout au long de l'année scolaire." },
      ]},
      { type: 'h2', text: 'Des instructeurs certifiés pour approfondir chaque matière' },
      { type: 'p', parts: [
        { text: "Au-delà des cours officiels, Udarsy accueille des " },
        { text: "instructeurs certifiés", href: '/instructors' },
        { text: " qui publient leurs propres cours vidéo et PDF. Ces contenus viennent enrichir la bibliothèque officielle avec des approches pédagogiques variées. Vous pouvez noter les cours de chaque instructeur et laisser des avis." },
      ]},
      { type: 'h2', text: 'Pour qui est fait Udarsy ?' },
      { type: 'ul', items: [
        'Élèves du collège préparant le BEPC ou le Brevet',
        'Lycéens en filière Scientifique, Littéraire ou Technologique',
        'Candidats libres au Baccalauréat cherchant des ressources complètes',
        'Enseignants souhaitant créer des salles de classe virtuelles',
        'Instructeurs et créateurs de contenu éducatif',
        'Parents qui veulent suivre la progression scolaire de leurs enfants',
      ]},
      { type: 'cta', text: "Commencez à apprendre gratuitement dès aujourd'hui et rejoignez des milliers d'élèves marocains.", href: '/signup', label: "S'inscrire gratuitement" },
    ],
  },

  {
    slug: 'comment-reussir-son-bac-maroc',
    readTime: '11 min',
    blocks: [
      { type: 'p', text: "Le Baccalauréat marocain est l'examen qui conditionne l'accès à l'enseignement supérieur et, souvent, l'orientation professionnelle de toute une vie. Réussir le BAC avec une bonne note n'est pas réservé aux élèves les plus doués — c'est d'abord une question d'organisation, de méthode et d'accès aux bonnes ressources. Ce guide rassemble les stratégies les plus efficaces, validées par des milliers d'élèves marocains." },
      { type: 'h2', text: "Construire un planning de révision réaliste" },
      { type: 'p', text: "La première erreur des candidats au BAC est de commencer à réviser trop tard, ou de réviser sans plan. Un planning de révision sérieux doit démarrer au moins quatre mois avant les épreuves. Découpez vos matières selon leur coefficient : en filière scientifique, les Mathématiques, la Physique-Chimie et la SVT méritent la majorité de votre temps. En filière littéraire, concentrez-vous sur la Langue arabe, la Philosophie et la Langue française. Consacrez trois à quatre heures de révision par jour, découpées en sessions de 45 minutes avec des pauses de 15 minutes." },
      { type: 'h2', text: "La méthode des examens passés : votre meilleur allié" },
      { type: 'p', parts: [
        { text: "Aucune technique de révision n'est plus efficace que de résoudre des examens nationaux des années précédentes. En vous confrontant aux vraies épreuves, vous apprenez à gérer le temps, à identifier les types de questions récurrents et à comprendre le niveau d'exigence du jury. Udarsy met à disposition des centaines d'examens corrigés depuis la " },
        { text: "page Explorer", href: '/explore' },
        { text: ". Commencez par les examens des trois dernières années pour chaque matière, puis remontez progressivement. Notez vos erreurs dans un carnet dédié : ce sont elles qui vous feront progresser le plus rapidement." },
      ]},
      { type: 'h2', text: "Calculer sa moyenne et anticiper ses résultats" },
      { type: 'p', parts: [
        { text: "Avant les épreuves finales, il est essentiel de connaître votre situation de départ. Le " },
        { text: "calculateur de notes BAC et Brevet", href: '/grades-calculator' },
        { text: " d'Udarsy vous permet de saisir vos notes de contrôle continu et de simuler différents scénarios selon vos coefficients de filière. Vous saurez exactement quelle note vous devez obtenir à chaque épreuve finale pour atteindre votre objectif — décrocher le BAC ou l'obtenir avec mention." },
      ]},
      { type: 'h2', text: "Les fiches de révision : synthétiser pour mieux retenir" },
      { type: 'p', parts: [
        { text: "Après avoir étudié un chapitre, résumez-le en une fiche d'une page maximum. Ce processus de synthèse oblige votre cerveau à sélectionner l'essentiel. Vos fiches deviennent ensuite vos outils de révision express la veille des examens. Si vos fiches sont bien faites, partagez-les avec la communauté depuis le " },
        { text: "hub de contributions", href: '/contributions' },
        { text: " : elles aideront des centaines d'élèves et vous rapporteront des points dans le " },
        { text: "classement des contributeurs", href: '/rankings' },
        { text: "." },
      ]},
      { type: 'h2', text: "Étudier en groupe : l'effet multiplicateur" },
      { type: 'p', parts: [
        { text: "Expliquer un concept à quelqu'un d'autre est la meilleure façon de vérifier si vous l'avez vraiment compris. Rejoignez les " },
        { text: "salles de chat d'étude Udarsy", href: '/profile/chat' },
        { text: " organisées par filière pour poser vos questions et découvrir des approches de résolution que vous n'auriez pas trouvées seul. Des milliers d'élèves marocains y révisent en ce moment même." },
      ]},
      { type: 'h2', text: "Rester informé des dates et annonces officielles" },
      { type: 'p', parts: [
        { text: "Pendant la période des examens, les informations changent vite. Inscriptions, changements de calendrier, proclamation des résultats — tout est publié en temps réel dans la section " },
        { text: "Actualités d'Udarsy", href: '/news' },
        { text: ". Ajoutez les dates clés dans votre " },
        { text: "calendrier Udarsy", href: '/calendar' },
        { text: " pour ne rien rater et planifier vos révisions en conséquence." },
      ]},
      { type: 'h2', text: "Le jour de l'examen : les règles d'or" },
      { type: 'ul', items: [
        "Lisez l'ensemble des questions avant de commencer à rédiger — cela vous aide à gérer votre temps",
        "Commencez par les questions que vous maîtrisez pour sécuriser les points faciles",
        "Ne bloquez pas plus de 20 % du temps sur une seule question difficile",
        "Montrez toujours votre démarche, même si vous n'atteignez pas le résultat final",
        "Relisez votre copie les dix dernières minutes pour corriger les erreurs d'inattention",
        "Dormez au moins huit heures la nuit précédente — la fatigue divise par deux l'efficacité cognitive",
      ]},
      { type: 'cta', text: "Accédez à tous les cours, exercices et examens du BAC gratuitement sur Udarsy.", href: '/explore', label: "Explorer les cours BAC" },
    ],
  },

  {
    slug: 'cours-gratuits-lycee-maroc',
    readTime: '9 min',
    blocks: [
      { type: 'p', parts: [
        { text: "Udarsy propose une bibliothèque pédagogique complète pour tous les niveaux du lycée marocain. Chaque cours est conçu en accord avec le programme officiel du Ministère de l'Éducation Nationale. Depuis la " },
        { text: "page Explorer", href: '/explore' },
        { text: ", sélectionnez votre niveau (1ère Bac, 2ème Bac), votre filière, puis la matière souhaitée. Vous pouvez aussi " },
        { text: "parcourir les cours par filière", href: '/courses' },
        { text: " pour une vue d'ensemble organisée de tout le contenu de votre cursus." },
      ]},
      { type: 'h2', text: 'Matières disponibles sur Udarsy' },
      { type: 'ul', items: [
        'Mathématiques — Analyse, Algèbre, Probabilités et Statistiques',
        'Physique-Chimie — Mécanique, Électricité, Thermodynamique, Chimie organique',
        'Sciences de la Vie et de la Terre (SVT) — Toutes les filières',
        'Langue Arabe et Éducation Islamique',
        'Langue Française — Littérature et Linguistique',
        'Histoire-Géographie — Programme national marocain',
        'Philosophie — Toutes les filières',
        'Sciences Économiques et Sociales (filière SES)',
      ]},
      { type: 'h2', text: 'Cours en PDF : clairs, imprimables, téléchargeables' },
      { type: 'p', parts: [
        { text: "Chaque chapitre est disponible en PDF téléchargeable, rédigé avec des définitions précises, des propriétés illustrées et des exercices d'application progressifs. Les PDFs sont optimisés pour la lecture sur écran mobile et pour l'impression. Le plan gratuit inclut 10 téléchargements par mois. Pour télécharger plus, consultez le " },
        { text: "hub de téléchargements", href: '/download' },
        { text: " ou découvrez les " },
        { text: "plans Pro et Premium", href: '/pricing' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Vidéos explicatives : apprendre en regardant' },
      { type: 'p', text: "Des enseignants marocains expérimentés expliquent chaque notion en vidéo, en darija ou en français selon la matière. Les vidéos sont volontairement courtes — entre 10 et 20 minutes — pour correspondre à la durée naturelle de concentration d'un élève. Elles sont structurées en trois temps : rappel des prérequis, explication du nouveau concept, application sur un exemple résolu. Vous pouvez mettre en pause, revenir en arrière et re-regarder autant de fois que nécessaire — un avantage impossible en classe." },
      { type: 'h2', text: 'Exercices corrigés et examens nationaux' },
      { type: 'p', text: "Pour chaque leçon, des séries d'exercices avec corrections détaillées permettent de valider vos acquis à votre propre rythme. Les exercices sont classés par niveau : application directe du cours, exercices intermédiaires et problèmes de type BAC. Les examens régionaux et nationaux des années précédentes — avec leurs corrections complètes — vous préparent au format officiel de l'épreuve. C'est la ressource la plus précieuse en période de révision intensive." },
      { type: 'h2', text: 'Suivre sa progression matière par matière' },
      { type: 'p', parts: [
        { text: "Chaque leçon que vous consultez est automatiquement enregistrée dans votre tableau de bord personnel. Depuis " },
        { text: "votre profil", href: '/profile' },
        { text: ", vous voyez votre taux d'avancement par matière et le temps total passé à étudier. Ajoutez vos leçons préférées à " },
        { text: "vos favoris", href: '/favorites/courses' },
        { text: " pour les retrouver rapidement sans naviguer à chaque fois dans le curriculum." },
      ]},
      { type: 'h2', text: 'Enrichir la bibliothèque commune' },
      { type: 'p', parts: [
        { text: "Si vous avez préparé une fiche utile ou trouvé une ressource de qualité, partagez-la via le " },
        { text: "hub de contributions", href: '/contributions' },
        { text: ". Chaque ressource approuvée est mise à la disposition de tous les élèves et vous rapporte des points dans le " },
        { text: "classement général des contributeurs", href: '/rankings' },
        { text: "." },
      ]},
      { type: 'cta', text: "Accédez gratuitement à des milliers de cours PDF, vidéos et exercices pour le lycée marocain.", href: '/explore', label: "Explorer les cours" },
    ],
  },

  {
    slug: 'premiers-pas-sur-udarsy',
    readTime: '8 min',
    blocks: [
      { type: 'p', text: "Vous venez de découvrir Udarsy et vous ne savez pas par où commencer ? Ce guide vous accompagne pas à pas, de la création de votre compte jusqu'à votre première session de révision productive. Chaque étape est conçue pour que vous exploitiez rapidement l'ensemble des fonctionnalités de la plateforme." },
      { type: 'h2', text: 'Étape 1 — Créer votre compte en 30 secondes' },
      { type: 'p', parts: [
        { text: "Rendez-vous sur la " },
        { text: "page d'inscription", href: '/signup' },
        { text: " et entrez votre adresse e-mail ainsi qu'un mot de passe sécurisé. Vous pouvez aussi vous connecter directement avec votre compte Google. Une fois l'e-mail de confirmation reçu, votre compte est activé et vous accédez à tout le contenu gratuit. Si vous avez déjà un compte, allez directement sur la " },
        { text: "page de connexion", href: '/login' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Étape 2 — Compléter votre profil' },
      { type: 'p', parts: [
        { text: "Un profil complet change radicalement votre expérience sur Udarsy. Depuis " },
        { text: "votre profil", href: '/profile' },
        { text: ", ajoutez une photo, renseignez votre niveau scolaire et choisissez votre filière. La plateforme adapte alors ses recommandations et affiche en priorité les ressources pertinentes pour votre cursus. Configurez vos préférences de notifications depuis " },
        { text: "vos paramètres", href: '/settings' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Étape 3 — Explorer les cours' },
      { type: 'p', parts: [
        { text: "Cliquez sur « Explorer » pour naviguer dans le curriculum marocain. Sélectionnez votre niveau, votre filière, puis la matière souhaitée. La " },
        { text: "page Explorer", href: '/explore' },
        { text: " suit la hiérarchie officielle : École → Niveau → Filière → Matière → Leçon. La " },
        { text: "page Cours", href: '/courses' },
        { text: " vous permet aussi de naviguer directement par filière en un ou deux clics." },
      ]},
      { type: 'h2', text: 'Étape 4 — Télécharger pour étudier hors ligne' },
      { type: 'p', parts: [
        { text: "Dès votre première connexion, profitez de vos 10 téléchargements mensuels gratuits. Le " },
        { text: "hub de téléchargements", href: '/download' },
        { text: " centralise toutes les ressources disponibles en PDF. Si vous avez besoin de télécharger davantage, les " },
        { text: "plans Pro et Premium", href: '/pricing' },
        { text: " offrent jusqu'à 100 ou des téléchargements illimités chaque mois." },
      ]},
      { type: 'h2', text: 'Étape 5 — Rejoindre la communauté' },
      { type: 'p', parts: [
        { text: "Les " },
        { text: "salles de chat", href: '/profile/chat' },
        { text: " vous permettent d'échanger en temps réel avec des camarades du même niveau. Le " },
        { text: "hub de contributions", href: '/contributions' },
        { text: " vous invite à partager vos meilleures fiches de révision. Plus vous contribuez, plus vous montez dans le " },
        { text: "classement général", href: '/rankings' },
        { text: " et débloquez des badges." },
      ]},
      { type: 'h2', text: "Étape 6 — Rester informé tout au long de l'année" },
      { type: 'p', parts: [
        { text: "Ne ratez aucune information importante grâce à la section " },
        { text: "Actualités", href: '/news' },
        { text: " qui publie en temps réel les annonces du Ministère de l'Éducation. Le " },
        { text: "calendrier scolaire interactif", href: '/calendar' },
        { text: " affiche les événements officiels et vous permet d'ajouter vos propres rappels personnels." },
      ]},
      { type: 'cta', text: "Créez votre compte gratuit et commencez à apprendre dès maintenant.", href: '/signup', label: "Créer mon compte" },
    ],
  },

  {
    slug: 'salles-chat-etude-udarsy',
    readTime: '7 min',
    blocks: [
      { type: 'p', text: "Étudier seul peut être décourageant, surtout pendant les longues semaines de révision avant le BAC ou le Brevet. La solitude érode la motivation et laisse les doutes sans réponse. C'est pour cela qu'Udarsy a intégré un système de salles de chat en temps réel : des espaces virtuels où des milliers d'élèves marocains se retrouvent chaque jour pour poser leurs questions, partager leurs méthodes et réviser ensemble." },
      { type: 'h2', text: 'Comment fonctionnent les salles de chat ?' },
      { type: 'p', parts: [
        { text: "Chaque salle de chat est organisée par niveau scolaire et par filière. Dès que vous avez renseigné votre niveau dans " },
        { text: "votre profil", href: '/profile' },
        { text: ", Udarsy vous suggère automatiquement les salles les plus pertinentes. Accédez-y directement depuis la section " },
        { text: "Chat de votre profil", href: '/profile/chat' },
        { text: "." },
      ]},
      { type: 'ul', items: [
        "Messagerie instantanée avec d'autres élèves du même niveau et de la même filière",
        "Réactions emoji pour interagir rapidement sans interrompre le fil de conversation",
        "Réponses en thread pour garder les discussions organisées par sujet",
        "Signalement de messages inappropriés pour maintenir un environnement sain",
        "Historique des messages conservé pour retrouver une réponse utile donnée plus tôt",
      ]},
      { type: 'h2', text: 'Les salles de classe des enseignants vérifiés' },
      { type: 'p', parts: [
        { text: "Les enseignants vérifiés sur Udarsy peuvent créer des salles de classe privées avec un code d'invitation unique. Les élèves rejoignent la salle en saisissant le code sur la " },
        { text: "page de rejoindre une salle", href: '/teacher/join' },
        { text: ". Ces espaces privés sont idéaux pour des sessions de révision encadrées avant les examens. Pour trouver un enseignant vérifié dans votre matière, consultez l'" },
        { text: "annuaire des enseignants", href: '/teacher' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Pourquoi étudier en groupe fonctionne' },
      { type: 'p', text: "La recherche en sciences cognitives est formelle : expliquer un concept à quelqu'un d'autre est l'une des façons les plus efficaces de le consolider dans sa propre mémoire. Quand vous formulez une explication, vous êtes obligé d'identifier et de combler vos propres lacunes. Les questions des autres élèves vous font aussi réviser des notions que vous pensiez maîtriser. De plus, la dynamique de groupe crée une émulation positive qui maintient la motivation sur la durée." },
      { type: 'h2', text: 'Contribuer à la communauté et grimper dans le classement' },
      { type: 'p', parts: [
        { text: "Au-delà du chat, partagez vos meilleures ressources dans le " },
        { text: "hub de contributions", href: '/contributions' },
        { text: ". Chaque fiche ou exercice approuvé vous rapporte des points dans le " },
        { text: "classement des contributeurs", href: '/rankings' },
        { text: ". Les élèves les plus actifs reçoivent des badges et une reconnaissance publique sur la plateforme." },
      ]},
      { type: 'cta', text: "Rejoignez votre salle d'étude et connectez-vous avec des milliers de camarades marocains.", href: '/profile/chat', label: "Accéder aux salles de chat" },
    ],
  },

  {
    slug: 'abonnements-udarsy-gratuit-pro-premium',
    readTime: '8 min',
    blocks: [
      { type: 'p', parts: [
        { text: "Udarsy propose trois niveaux d'accès adaptés à tous les profils et tous les budgets. La grande majorité du contenu est accessible gratuitement, mais les plans payants débloquent des avantages significatifs. Avant de choisir, consultez la " },
        { text: "page Tarifs complète", href: '/pricing' },
        { text: " pour comparer les offres côte à côte." },
      ]},
      { type: 'h2', text: "Plan Gratuit — L'essentiel, sans débourser un centime" },
      { type: 'p', text: "Le plan gratuit d'Udarsy n'est pas une version bridée destinée à frustrer l'utilisateur — c'est une offre complète qui couvre la grande majorité des besoins quotidiens d'un élève marocain. Des milliers de cours, d'exercices et d'examens sont accessibles sans aucun paiement ni carte bancaire requise." },
      { type: 'ul', items: [
        "Accès aux cours de base pour toutes les matières et tous les niveaux du programme officiel",
        "10 téléchargements de PDF par mois pour étudier hors ligne",
        "Participation aux salles de chat communautaires par niveau et filière",
        "Calendrier scolaire officiel et accès à toutes les actualités éducatives",
        "Suivi de progression de base — leçons vues, temps d'étude, favoris",
        "2 contributions par jour vers le hub de ressources communautaires",
      ]},
      { type: 'h2', text: 'Plan Pro — 199 MAD/mois ou 900 MAD/an' },
      { type: 'p', parts: [
        { text: "Le plan Pro est idéal pour les lycéens en préparation intensive du BAC ou pour ceux qui ont besoin d'étudier hors ligne fréquemment. Il débloque les cours premium et multiplie par dix le quota de téléchargements. Consultez le " },
        { text: "hub de téléchargements", href: '/download' },
        { text: " pour voir comment maximiser vos téléchargements mensuels." },
      ]},
      { type: 'ul', items: [
        "Accès à tous les cours premium et examens exclusifs",
        "100 téléchargements par mois — idéal pour une révision intensive du BAC",
        "Expérience sans publicités sur toute la plateforme",
        "Suivi de progression avancé avec statistiques détaillées par matière",
        "5 contributions par jour vers le hub de ressources",
        "Économie de 25% avec l'abonnement annuel (900 MAD au lieu de 2 388 MAD)",
      ]},
      { type: 'h2', text: 'Plan Premium — 299 MAD/mois ou 1 900 MAD/an' },
      { type: 'p', text: "Le plan Premium est conçu pour les élèves qui veulent le meilleur sans compromis. Téléchargements illimités, support prioritaire 24h/7j, accès aux cours exclusifs des instructeurs certifiés et un badge visible sur votre profil communautaire. L'économie sur l'abonnement annuel est particulièrement avantageuse : 1 900 MAD au lieu de 3 588 MAD en paiement mensuel, soit 47% d'économie." },
      { type: 'ul', items: [
        "Accès illimité à l'intégralité du contenu, y compris les cours d'instructeurs certifiés",
        "Téléchargements illimités pour étudier hors ligne sans aucune restriction",
        "Support prioritaire avec temps de réponse garanti",
        "Badge Premium visible sur votre profil pour la communauté",
        "10 contributions par jour vers le hub de ressources",
      ]},
      { type: 'h2', text: 'Comment choisir et comment changer de plan ?' },
      { type: 'p', parts: [
        { text: "Commencez toujours par le plan gratuit. Si vous préparez le BAC intensivement ou que les publicités vous déconcentrent, le Pro est le meilleur rapport qualité-prix. Vous pouvez modifier votre abonnement à tout moment depuis " },
        { text: "vos paramètres de compte", href: '/settings' },
        { text: ". Le passage à un plan supérieur est immédiat. Pour tous les détails, rendez-vous sur la " },
        { text: "page Tarifs", href: '/pricing' },
        { text: "." },
      ]},
      { type: 'cta', text: "Comparez tous les plans et choisissez celui qui correspond à vos besoins.", href: '/pricing', label: "Voir les tarifs complets" },
    ],
  },

  {
    slug: 'devenir-enseignant-instructeur-udarsy',
    readTime: '9 min',
    blocks: [
      { type: 'p', text: "Udarsy ne serait rien sans ses enseignants et ses créateurs de contenu. La qualité de la plateforme repose sur la diversité et l'expertise de ceux qui partagent leur savoir. Si vous êtes professeur en activité, étudiant avancé ou expert dans une matière scolaire, vous pouvez rejoindre la communauté Udarsy et impacter la trajectoire de milliers d'élèves à travers le Maroc." },
      { type: 'h2', text: "Enseignant ou Instructeur : quelle est la différence ?" },
      { type: 'h3', text: 'Le rôle Enseignant (Teacher)' },
      { type: 'p', parts: [
        { text: "Un enseignant sur Udarsy est un professeur vérifié qui peut créer des salles de classe privées, gérer ses élèves et organiser des sessions de révision en ligne. Son profil public est accessible dans l'" },
        { text: "annuaire des enseignants", href: '/teacher' },
        { text: ". Pour devenir enseignant, soumettez une candidature avec une vidéo de démonstration de cinq minutes depuis la " },
        { text: "page de candidature enseignant", href: '/apply-teacher' },
        { text: "." },
      ]},
      { type: 'h3', text: 'Le rôle Instructeur' },
      { type: 'p', parts: [
        { text: "Un instructeur est un créateur de contenu qui publie ses propres cours vidéo et PDFs. Ses cours sont accessibles dans l'" },
        { text: "annuaire des instructeurs", href: '/instructors' },
        { text: ". Il dispose d'un " },
        { text: "tableau de bord dédié", href: '/instructor-dashboard' },
        { text: " pour suivre ses statistiques. Pour devenir instructeur, soumettez votre candidature depuis la " },
        { text: "page de candidature instructeur", href: '/apply-instructor' },
        { text: "." },
      ]},
      { type: 'h2', text: "Processus de candidature enseignant, étape par étape" },
      { type: 'ul', items: [
        "Créez un compte Udarsy si ce n'est pas déjà fait",
        "Rendez-vous sur la page de candidature enseignant et remplissez votre profil (matière, niveau, expérience)",
        "Enregistrez une courte vidéo de démonstration de cinq minutes montrant votre style pédagogique",
        "Soumettez vos documents de vérification (diplômes, attestations d'enseignement)",
        "L'équipe Udarsy examine votre candidature sous 48 heures ouvrées",
        "Une fois validé, accédez au tableau de bord enseignant pour gérer vos salles",
      ]},
      { type: 'h2', text: "Processus de candidature instructeur" },
      { type: 'ul', items: [
        "Accédez à la page de candidature instructeur depuis votre compte connecté",
        "Décrivez votre expertise, votre spécialité et le public cible de vos cours",
        "Téléchargez vos premiers cours (vidéo + PDF) pour évaluation de la qualité",
        "Après validation, votre profil instructeur devient public sur l'annuaire",
        "Gérez votre catalogue et suivez vos statistiques en temps réel",
      ]},
      { type: 'h2', text: "Gérer votre activité après validation" },
      { type: 'p', parts: [
        { text: "Les enseignants accèdent à leur " },
        { text: "tableau de bord dédié", href: '/teacher/dashboard' },
        { text: " pour créer des salles de classe, inviter des élèves et organiser des sessions. Les instructeurs disposent de leur propre " },
        { text: "espace de gestion des cours", href: '/instructor-dashboard' },
        { text: " pour publier de nouveaux contenus, suivre les vues et lire les retours de la communauté." },
      ]},
      { type: 'cta', text: "Rejoignez la communauté des enseignants et instructeurs Udarsy.", href: '/apply-teacher', label: "Candidater comme enseignant" },
    ],
  },

  {
    slug: 'cours-hors-ligne-telechargement',
    readTime: '6 min',
    blocks: [
      { type: 'p', text: "L'accès à internet n'est pas toujours garanti, surtout en zone rurale, dans les transports ou lors de coupures de réseau. Compter sur une connexion stable pour réviser la veille d'un examen est un risque que vous ne devriez pas prendre. C'est pourquoi Udarsy permet de télécharger tous ses cours en PDF pour les consulter hors ligne, à tout moment, depuis n'importe quel appareil." },
      { type: 'h2', text: 'Le hub de téléchargements : tout au même endroit' },
      { type: 'p', parts: [
        { text: "Le " },
        { text: "hub de téléchargements", href: '/download' },
        { text: " centralise toutes les ressources disponibles en PDF sur Udarsy. Vous pouvez y naviguer par matière, filtrer par niveau et télécharger directement les fichiers qui vous intéressent. Vos téléchargements passés y sont archivés pour un accès rapide — pratique pour retrouver un cours en quelques secondes." },
      ]},
      { type: 'h2', text: 'Quota de téléchargements selon votre plan' },
      { type: 'p', parts: [
        { text: "Le plan gratuit inclut 10 PDF par mois — suffisant pour les matières essentielles d'une semaine de révision. Le plan Pro monte à 100 téléchargements mensuels, idéal pour une préparation intensive au BAC. Le plan Premium offre des téléchargements illimités. Pour changer de plan, consultez la " },
        { text: "page Tarifs", href: '/pricing' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Comment télécharger un cours, étape par étape' },
      { type: 'p', parts: [
        { text: "Naviguez vers la leçon qui vous intéresse depuis la " },
        { text: "page Explorer", href: '/explore' },
        { text: " ou depuis la " },
        { text: "page Cours", href: '/courses' },
        { text: ". Sur la page de la leçon, cliquez sur « Télécharger » à côté du PDF souhaité. Le fichier se sauvegarde immédiatement dans vos téléchargements. Sur mobile, retrouvez-le dans votre application Fichiers. Vous pouvez ensuite l'ouvrir avec n'importe quel lecteur PDF." },
      ]},
      { type: 'h2', text: 'Organiser ses fichiers pour retrouver ses cours rapidement' },
      { type: 'p', text: "Créez des dossiers par matière sur votre téléphone ou ordinateur : un dossier « Maths BAC », un dossier « Physique », un dossier « SVT », etc. Nommez chaque fichier avec le numéro de chapitre pour le retrouver en quelques secondes le jour de la révision. Cette organisation simple vous fait gagner un temps précieux quand vous révisez sous pression." },
      { type: 'h2', text: 'Gérer votre quota et vos favoris' },
      { type: 'p', parts: [
        { text: "Votre compteur de téléchargements se réinitialise le premier de chaque mois. Pour optimiser votre quota, téléchargez en priorité les chapitres à fort coefficient. Depuis " },
        { text: "votre profil", href: '/profile' },
        { text: ", suivez votre utilisation mensuelle et consultez les leçons que vous avez ajoutées à " },
        { text: "vos favoris", href: '/favorites/courses' },
        { text: " pour les télécharger directement." },
      ]},
      { type: 'cta', text: "Accédez au hub de téléchargements et préparez-vous à étudier n'importe où.", href: '/download', label: "Accéder aux téléchargements" },
    ],
  },

  {
    slug: 'hub-contributions-communaute',
    readTime: '7 min',
    blocks: [
      { type: 'p', text: "Udarsy n'est pas qu'une plateforme de consommation passive de cours — c'est une communauté vivante où les élèves s'entraident activement. Le Hub de contributions est l'espace où chaque membre peut partager ses ressources pédagogiques personnelles et enrichir la bibliothèque commune pour l'ensemble des élèves marocains. Plus vous contribuez, plus la plateforme devient utile pour tous." },
      { type: 'h2', text: "Qu'est-ce qu'une contribution ?" },
      { type: 'p', text: "Une contribution est n'importe quelle ressource pédagogique que vous jugez utile pour vos camarades : une fiche de synthèse soigneusement rédigée, un exercice trouvé sur internet, un corrigé que vous avez développé vous-même, ou un lien vers une vidéo ou un site éducatif de qualité. La seule condition est que la ressource soit pertinente pour le programme officiel marocain." },
      { type: 'h2', text: 'Types de ressources acceptées' },
      { type: 'ul', items: [
        "Fiches de révision (PDF, Word, image numérisée propre)",
        "Exercices avec ou sans corrigés détaillés",
        "Résumés de chapitres clairs et bien structurés",
        "Liens vers des vidéos ou sites éducatifs fiables et pertinents",
        "Examens régionaux ou locaux non encore disponibles sur Udarsy",
        "Schémas, tableaux récapitulatifs, cartes mentales",
      ]},
      { type: 'h2', text: 'Comment soumettre votre première contribution' },
      { type: 'p', parts: [
        { text: "Connectez-vous à votre compte et rendez-vous sur le " },
        { text: "hub de contributions", href: '/contributions' },
        { text: ". Cliquez sur « Soumettre une ressource », sélectionnez la matière et le chapitre correspondant, puis téléchargez votre fichier ou collez le lien URL. L'équipe Udarsy examine chaque contribution sous 24 à 48 heures. Si approuvée, elle est publiée immédiatement et accessible à tous les élèves." },
      ]},
      { type: 'h2', text: 'Limites quotidiennes selon votre abonnement' },
      { type: 'p', parts: [
        { text: "Le plan gratuit permet 2 contributions par jour, le plan Pro 5 et le plan Premium 10. Pour contribuer davantage, découvrez les " },
        { text: "plans Pro et Premium", href: '/pricing' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Le classement des contributeurs et les badges' },
      { type: 'p', parts: [
        { text: "Chaque contribution approuvée vous rapporte des points qui vous font monter dans le " },
        { text: "classement général des contributeurs", href: '/rankings' },
        { text: ". Les meilleurs contributeurs reçoivent des badges affichés sur leur profil et une visibilité accrue dans la communauté. C'est une façon concrète de transformer votre travail personnel en aide collective." },
      ]},
      { type: 'h2', text: 'Suivre vos contributions depuis votre profil' },
      { type: 'p', parts: [
        { text: "Depuis " },
        { text: "votre profil", href: '/profile' },
        { text: ", accédez à l'historique complet de toutes vos contributions : statut (en attente, approuvée, rejetée), nombre de vues générées et retours de l'équipe. Cet historique vous permet de mesurer votre impact réel sur la communauté." },
      ]},
      { type: 'cta', text: "Partagez vos ressources et contribuez à la réussite de milliers d'élèves marocains.", href: '/contributions', label: "Accéder au hub de contributions" },
    ],
  },

  {
    slug: 'calendrier-scolaire-maroc-2025-2026',
    readTime: '7 min',
    blocks: [
      { type: 'p', parts: [
        { text: "Bien organiser son année scolaire commence par connaître toutes les dates importantes. Udarsy centralise le calendrier officiel du Ministère de l'Éducation Nationale marocain directement sur la " },
        { text: "page Calendrier", href: '/calendar' },
        { text: ", enrichi d'un espace personnel où vous ajoutez vos propres rappels, contrôles et todos." },
      ]},
      { type: 'h2', text: "Structure de l'année scolaire 2025-2026" },
      { type: 'ul', items: [
        "Rentrée scolaire : début septembre 2025 pour tous les niveaux",
        "1er semestre : Septembre 2025 – Janvier 2026",
        "Conseils de classe du 1er semestre : Janvier 2026",
        "2ème semestre : Janvier 2026 – Juin 2026",
        "Examens de contrôle et de fin d'année : Mai – Juin 2026",
      ]},
      { type: 'h2', text: 'Vacances scolaires officielles' },
      { type: 'ul', items: [
        "Toussaint : fin octobre – début novembre 2025 (environ 1 semaine)",
        "Hiver : fin décembre 2025 – début janvier 2026 (environ 2 semaines)",
        "Mi-semestre : mi-février 2026 (environ 1 semaine)",
        "Printemps : fin mars – début avril 2026 (environ 2 semaines)",
        "Grandes vacances d'été : à partir de mi-juin 2026",
      ]},
      { type: 'h2', text: 'Examens du Brevet (BEPC) 2026' },
      { type: 'p', parts: [
        { text: "Les épreuves du Brevet se tiennent généralement fin juin. La proclamation des résultats intervient environ deux semaines après les dernières épreuves. Suivez les annonces officielles en temps réel dans la section " },
        { text: "Actualités d'Udarsy", href: '/news' },
        { text: " et préparez-vous avec les " },
        { text: "examens passés disponibles sur la plateforme", href: '/explore' },
        { text: "." },
      ]},
      { type: 'h2', text: 'Examens du Baccalauréat 2026' },
      { type: 'p', text: "Le BAC marocain se déroule en deux sessions : la session normale en juin 2026 et la session de rattrapage en juillet 2026. Les résultats de la session normale sont publiés début juillet. Les épreuves de la session normale se tiennent généralement sur une semaine, réparties selon les filières. Notez toutes ces dates dans votre agenda dès maintenant — elles structurent tout votre planning de révision." },
      { type: 'h2', text: 'Planifier ses révisions à partir du calendrier' },
      { type: 'p', parts: [
        { text: "Comptez à rebours depuis les épreuves et calculez combien de semaines il vous reste par matière. Utilisez le " },
        { text: "calculateur de notes", href: '/grades-calculator' },
        { text: " pour estimer la note à atteindre selon vos résultats de contrôle continu. Accédez aux " },
        { text: "cours et examens officiels sur Udarsy", href: '/explore' },
        { text: " pour structurer vos sessions. Téléchargez vos ressources à l'avance depuis le " },
        { text: "hub de téléchargements", href: '/download' },
        { text: " pour étudier sans connexion pendant les révisions intensives." },
      ]},
      { type: 'h2', text: 'Votre calendrier personnel sur Udarsy' },
      { type: 'p', parts: [
        { text: "Au-delà des événements officiels, le " },
        { text: "calendrier Udarsy", href: '/calendar' },
        { text: " vous permet d'ajouter vos propres contrôles, sessions de révision et todos. Tout votre agenda scolaire — événements nationaux et agenda personnel — est centralisé en un seul endroit accessible depuis n'importe quel appareil." },
      ]},
      { type: 'cta', text: "Consultez le calendrier scolaire interactif et ajoutez vos propres rappels sur Udarsy.", href: '/calendar', label: "Ouvrir le calendrier" },
    ],
  },
];

// ─── Push to API ───────────────────────────────────────────────────────────────
async function run() {
  // 1. Fetch existing posts to get their _id
  const res = await fetch(`${BASE}/blog?all=1`, { headers: H });
  if (!res.ok) { console.error('Failed to fetch posts:', res.status); process.exit(1); }
  const existing = await res.json();
  console.log(`Found ${existing.length} posts in the database.`);

  for (const post of posts) {
    const db = existing.find(p => p.slug === post.slug);
    if (!db) {
      console.log(`  SKIP  ${post.slug} — not found in DB`);
      continue;
    }

    const payload = { blocks: post.blocks, readTime: post.readTime };
    const up = await fetch(`${BASE}/blog/${db._id}`, {
      method: 'PUT',
      headers: H,
      body: JSON.stringify(payload),
    });

    if (up.ok) {
      console.log(`  OK    ${post.slug}`);
    } else {
      const text = await up.text();
      console.error(`  FAIL  ${post.slug} — ${up.status}: ${text}`);
    }
  }

  console.log('Done.');
}

run().catch(err => { console.error(err); process.exit(1); });
